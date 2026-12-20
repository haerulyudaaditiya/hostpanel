package service

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"os"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"hostpanel/internal/executor"
	"hostpanel/internal/store"
)

const (
	healthCacheTTL         = 5 * time.Second
	serviceCooldownTTL     = 10 * time.Second
	initialCPUSampleWindow = 150 * time.Millisecond
)

type LoadAverage struct {
	One     float64 `json:"one"`
	Five    float64 `json:"five"`
	Fifteen float64 `json:"fifteen"`
}

type RAMMetrics struct {
	TotalBytes     uint64  `json:"total_bytes"`
	UsedBytes      uint64  `json:"used_bytes"`
	AvailableBytes uint64  `json:"available_bytes"`
	Percent        float64 `json:"percent"`
}

type DiskMountMetrics struct {
	Mount      string  `json:"mount"`
	Label      string  `json:"label"`
	TotalBytes uint64  `json:"total_bytes"`
	UsedBytes  uint64  `json:"used_bytes"`
	AvailBytes uint64  `json:"avail_bytes"`
	Percent    float64 `json:"percent"`
}

type SystemHostMetrics struct {
	CPUPercent    float64            `json:"cpu_percent"`
	CPUCores      int                `json:"cpu_cores"`
	LoadAvg       LoadAverage        `json:"load_avg"`
	RAM           RAMMetrics         `json:"ram"`
	UptimeSeconds int64              `json:"uptime_seconds"`
	Disks         []DiskMountMetrics `json:"disks"`
}

type SystemRuntimeMetrics struct {
	ProcessUptimeSeconds int64  `json:"process_uptime_seconds"`
	SQLiteStatus         string `json:"sqlite_status"`
	SQLiteSizeBytes      int64  `json:"sqlite_size_bytes"`
}

type SystemHealthResponse struct {
	CollectedAt string                   `json:"collected_at"`
	Host        SystemHostMetrics        `json:"host"`
	Runtime     SystemRuntimeMetrics     `json:"runtime"`
	Container   executor.ContainerHealth `json:"container"`
}

type ServiceControlInput struct {
	Service string `json:"service"`
	Action  string `json:"action"`
}

type ServiceControlResult struct {
	Service         string `json:"service"`
	Action          string `json:"action"`
	State           string `json:"state"`
	CooldownSeconds int    `json:"cooldown_seconds"`
	Message         string `json:"message"`
}

type cpuSample struct {
	idle  uint64
	total uint64
}

type systemHealthState struct {
	startedAt time.Time
	now       func() time.Time

	cpuMu      sync.Mutex
	hasLastCPU bool
	lastCPU    cpuSample

	healthMu       sync.Mutex
	hasCached      bool
	cachedHealth   SystemHealthResponse
	cachedHealthAt time.Time

	cooldownMu sync.Mutex
	cooldowns  map[string]time.Time
}

func newSystemHealthState() *systemHealthState {
	now := time.Now
	return &systemHealthState{
		startedAt: now(),
		now:       now,
		cooldowns: make(map[string]time.Time),
	}
}

func (s *AdminService) GetSystemHealth(ctx context.Context) (SystemHealthResponse, error) {
	now := s.health.now()

	s.health.healthMu.Lock()
	defer s.health.healthMu.Unlock()

	if s.health.hasCached && now.Sub(s.health.cachedHealthAt) < healthCacheTTL {
		return s.health.cachedHealth, nil
	}

	host := s.collectSystemHostMetrics(ctx)
	rtMetrics := s.collectRuntimeMetrics(ctx)
	containerHealth, err := s.exec.GetContainerHealth(ctx)
	if err != nil {
		containerHealth = executor.ContainerHealth{
			Name:     s.cfg.LXDContainerName,
			State:    "unreachable",
			Services: []executor.SystemServiceInfo{},
			Error:    err.Error(),
		}
	}

	resp := SystemHealthResponse{
		CollectedAt: now.UTC().Format(time.RFC3339),
		Host:        host,
		Runtime:     rtMetrics,
		Container:   containerHealth,
	}

	s.health.cachedHealth = resp
	s.health.cachedHealthAt = now
	s.health.hasCached = true

	return resp, nil
}

func (s *AdminService) invalidateSystemHealthCache() {
	s.health.healthMu.Lock()
	s.health.hasCached = false
	s.health.healthMu.Unlock()
}

func (s *AdminService) ControlSystemService(ctx context.Context, actor store.User, input ServiceControlInput, ip string) (ServiceControlResult, error) {
	serviceName := strings.ToLower(strings.TrimSpace(input.Service))
	action := strings.ToLower(strings.TrimSpace(input.Action))

	if executor.IsReadOnlySystemService(serviceName) {
		return ServiceControlResult{}, newAppError(http.StatusForbidden, "SERVICE_READ_ONLY", "Service is read-only and cannot be controlled from the panel")
	}
	if err := executor.ValidateControllableService(serviceName); err != nil {
		return ServiceControlResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
	}
	if err := executor.ValidateServiceAction(action); err != nil {
		return ServiceControlResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
	}

	now := s.health.now()
	s.health.cooldownMu.Lock()
	if lastAt, ok := s.health.cooldowns[serviceName]; ok {
		elapsed := now.Sub(lastAt)
		if elapsed < serviceCooldownTTL {
			remaining := int(math.Ceil((serviceCooldownTTL - elapsed).Seconds()))
			if remaining < 1 {
				remaining = 1
			}
			s.health.cooldownMu.Unlock()
			return ServiceControlResult{}, newAppError(
				http.StatusTooManyRequests,
				"COOLDOWN_ACTIVE",
				fmt.Sprintf("Tunggu %d detik sebelum menjalankan aksi lagi pada %s", remaining, serviceName),
			)
		}
	}
	s.health.cooldowns[serviceName] = now
	s.health.cooldownMu.Unlock()

	state, err := s.exec.ControlService(ctx, serviceName, action)
	if err != nil {
		compactErr := strings.ReplaceAll(strings.TrimSpace(err.Error()), "\n", " | ")
		if len(compactErr) > 300 {
			compactErr = compactErr[:300]
		}
		if auditErr := s.recordAuditStringTarget(
			ctx,
			actor,
			"service."+action,
			"service",
			serviceName,
			fmt.Sprintf("outcome=failed error=%s", compactErr),
			ip,
		); auditErr != nil {
			slog.Warn("record failed service control audit", "service", serviceName, "action", action, "error", auditErr)
		}
		return ServiceControlResult{}, newAppError(http.StatusUnprocessableEntity, "SERVICE_CONTROL_FAILED", strings.TrimSpace(err.Error()))
	}

	s.invalidateSystemHealthCache()

	if err := s.recordAuditStringTarget(
		ctx,
		actor,
		"service."+action,
		"service",
		serviceName,
		fmt.Sprintf("outcome=ok state=%s", state),
		ip,
	); err != nil {
		return ServiceControlResult{}, err
	}

	return ServiceControlResult{
		Service:         serviceName,
		Action:          action,
		State:           state,
		CooldownSeconds: int(serviceCooldownTTL.Seconds()),
		Message:         fmt.Sprintf("%s berhasil di-%s (%s)", serviceName, action, state),
	}, nil
}

func (s *AdminService) collectSystemHostMetrics(ctx context.Context) SystemHostMetrics {
	cpuPct := s.sampleCPUPercent(ctx)

	var loadAvg LoadAverage
	if rawLoad, err := os.ReadFile("/proc/loadavg"); err == nil {
		if parsed, parseErr := parseProcLoadAvg(string(rawLoad)); parseErr == nil {
			loadAvg = parsed
		}
	}

	var ram RAMMetrics
	if rawMem, err := os.ReadFile("/proc/meminfo"); err == nil {
		if parsed, parseErr := parseProcMemInfo(string(rawMem)); parseErr == nil {
			ram = parsed
		}
	}

	var uptimeSec int64
	if rawUptime, err := os.ReadFile("/proc/uptime"); err == nil {
		if parsed, parseErr := parseProcUptime(string(rawUptime)); parseErr == nil {
			uptimeSec = parsed
		}
	}

	disks := collectHostDisks(s.cfg.HostingDataDir())

	return SystemHostMetrics{
		CPUPercent:    cpuPct,
		CPUCores:      runtime.NumCPU(),
		LoadAvg:       loadAvg,
		RAM:           ram,
		UptimeSeconds: uptimeSec,
		Disks:         disks,
	}
}

func (s *AdminService) sampleCPUPercent(ctx context.Context) float64 {
	s.health.cpuMu.Lock()
	defer s.health.cpuMu.Unlock()

	rawFirst, err := os.ReadFile("/proc/stat")
	if err != nil {
		return 0
	}
	curr, err := parseProcStat(string(rawFirst))
	if err != nil {
		return 0
	}

	if !s.health.hasLastCPU {
		timer := time.NewTimer(initialCPUSampleWindow)
		select {
		case <-ctx.Done():
			timer.Stop()
			s.health.lastCPU = curr
			s.health.hasLastCPU = true
			return 0
		case <-timer.C:
		}

		rawSecond, err := os.ReadFile("/proc/stat")
		if err != nil {
			s.health.lastCPU = curr
			s.health.hasLastCPU = true
			return 0
		}
		second, err := parseProcStat(string(rawSecond))
		if err != nil {
			s.health.lastCPU = curr
			s.health.hasLastCPU = true
			return 0
		}
		pct := computeCPUPercent(curr, second)
		s.health.lastCPU = second
		s.health.hasLastCPU = true
		return pct
	}

	pct := computeCPUPercent(s.health.lastCPU, curr)
	s.health.lastCPU = curr
	return pct
}

func (s *AdminService) collectRuntimeMetrics(ctx context.Context) SystemRuntimeMetrics {
	procUptime := int64(s.health.now().Sub(s.health.startedAt).Seconds())
	if procUptime < 0 {
		procUptime = 0
	}

	sqliteStatus := "ok"
	pingCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	if err := s.store.Ping(pingCtx); err != nil {
		sqliteStatus = "error"
	}

	var sqliteSize int64
	dbPath := strings.TrimSpace(s.store.Path())
	if dbPath != "" && dbPath != ":memory:" && !strings.HasPrefix(dbPath, "file::memory:") {
		if info, err := os.Stat(dbPath); err == nil {
			sqliteSize = info.Size()
		}
	}

	return SystemRuntimeMetrics{
		ProcessUptimeSeconds: procUptime,
		SQLiteStatus:         sqliteStatus,
		SQLiteSizeBytes:      sqliteSize,
	}
}

func collectHostDisks(dataDir string) []DiskMountMetrics {
	disks := make([]DiskMountMetrics, 0, 2)
	if rootDisk, ok := readDiskStatfs("/", "Host & Data Klien (/)"); ok {
		disks = append(disks, rootDisk)
	}

	cleanDataDir := strings.TrimSpace(dataDir)
	if cleanDataDir == "" {
		return disks
	}
	rootInfo, errRoot := os.Stat("/")
	dataInfo, errData := os.Stat(cleanDataDir)
	if errRoot != nil || errData != nil {
		return disks
	}
	rootSys, okRoot := rootInfo.Sys().(*syscall.Stat_t)
	dataSys, okData := dataInfo.Sys().(*syscall.Stat_t)
	if okRoot && okData && rootSys.Dev != dataSys.Dev {
		if dataDisk, ok := readDiskStatfs(cleanDataDir, "Volume Data Klien"); ok {
			disks = append(disks, dataDisk)
		}
	}
	return disks
}

func readDiskStatfs(path, label string) (DiskMountMetrics, bool) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(path, &st); err != nil {
		return DiskMountMetrics{}, false
	}
	if st.Bsize <= 0 {
		return DiskMountMetrics{}, false
	}
	bsize := uint64(st.Bsize)
	total := st.Blocks * bsize
	avail := st.Bavail * bsize
	free := st.Bfree * bsize
	var used uint64
	if total >= free {
		used = total - free
	}
	var pct float64
	if total > 0 {
		pct = roundOneDecimal(float64(used) / float64(total) * 100)
	}
	return DiskMountMetrics{
		Mount:      path,
		Label:      label,
		TotalBytes: total,
		UsedBytes:  used,
		AvailBytes: avail,
		Percent:    pct,
	}, true
}

func parseProcStat(content string) (cpuSample, error) {
	for _, line := range strings.Split(content, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 5 || fields[0] != "cpu" {
			continue
		}
		var total uint64
		var idle uint64
		for i, raw := range fields[1:] {
			v, err := strconv.ParseUint(raw, 10, 64)
			if err != nil {
				return cpuSample{}, fmt.Errorf("parse /proc/stat field: %w", err)
			}
			total += v
			// fields[4] = idle, fields[5] = iowait
			if i == 3 || i == 4 {
				idle += v
			}
		}
		return cpuSample{idle: idle, total: total}, nil
	}
	return cpuSample{}, errors.New("cpu line not found in /proc/stat")
}

func computeCPUPercent(prev, curr cpuSample) float64 {
	if curr.total <= prev.total {
		return 0
	}
	totalDelta := curr.total - prev.total
	var idleDelta uint64
	if curr.idle > prev.idle {
		idleDelta = curr.idle - prev.idle
	}
	if idleDelta >= totalDelta {
		return 0
	}
	busy := totalDelta - idleDelta
	return roundOneDecimal(float64(busy) / float64(totalDelta) * 100)
}

func parseProcLoadAvg(content string) (LoadAverage, error) {
	fields := strings.Fields(content)
	if len(fields) < 3 {
		return LoadAverage{}, errors.New("invalid /proc/loadavg format")
	}
	one, err1 := strconv.ParseFloat(fields[0], 64)
	five, err2 := strconv.ParseFloat(fields[1], 64)
	fifteen, err3 := strconv.ParseFloat(fields[2], 64)
	if err1 != nil || err2 != nil || err3 != nil {
		return LoadAverage{}, errors.New("parse /proc/loadavg floats failed")
	}
	return LoadAverage{
		One:     one,
		Five:    five,
		Fifteen: fifteen,
	}, nil
}

func parseProcMemInfo(content string) (RAMMetrics, error) {
	var totalKB uint64
	var availKB uint64
	var hasTotal bool
	var hasAvail bool

	for _, line := range strings.Split(content, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		switch fields[0] {
		case "MemTotal:":
			v, err := strconv.ParseUint(fields[1], 10, 64)
			if err == nil {
				totalKB = v
				hasTotal = true
			}
		case "MemAvailable:":
			v, err := strconv.ParseUint(fields[1], 10, 64)
			if err == nil {
				availKB = v
				hasAvail = true
			}
		}
		if hasTotal && hasAvail {
			break
		}
	}

	if !hasTotal || !hasAvail {
		return RAMMetrics{}, errors.New("MemTotal or MemAvailable missing in /proc/meminfo")
	}

	totalBytes := totalKB * 1024
	availBytes := availKB * 1024
	var usedBytes uint64
	if totalBytes >= availBytes {
		usedBytes = totalBytes - availBytes
	}
	var pct float64
	if totalBytes > 0 {
		pct = roundOneDecimal(float64(usedBytes) / float64(totalBytes) * 100)
	}
	return RAMMetrics{
		TotalBytes:     totalBytes,
		UsedBytes:      usedBytes,
		AvailableBytes: availBytes,
		Percent:        pct,
	}, nil
}

func parseProcUptime(content string) (int64, error) {
	fields := strings.Fields(content)
	if len(fields) < 1 {
		return 0, errors.New("empty /proc/uptime")
	}
	secs, err := strconv.ParseFloat(fields[0], 64)
	if err != nil || secs < 0 {
		return 0, errors.New("invalid /proc/uptime value")
	}
	return int64(secs), nil
}
