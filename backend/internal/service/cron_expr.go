package service

import (
	"fmt"
	"strconv"
	"strings"
	"time"

	"hostpanel/internal/store"
)

var cronWIBLocation = time.FixedZone("WIB", 7*3600)

func CronWIBLocation() *time.Location {
	return cronWIBLocation
}

type CronExpr struct {
	minutes     [60]bool
	hours       [24]bool
	daysOfMonth [32]bool
	months      [13]bool
	daysOfWeek  [7]bool
	domWildcard bool
	dowWildcard bool
	normalized  string
}

func ParseCronExpr(raw string) (*CronExpr, error) {
	fields := strings.Fields(strings.TrimSpace(raw))
	if len(fields) != 5 {
		return nil, fmt.Errorf("ekspresi cron harus terdiri dari 5 kolom (menit jam tanggal bulan hari)")
	}

	expr := &CronExpr{
		domWildcard: fields[2] == "*",
		dowWildcard: fields[4] == "*",
		normalized:  strings.Join(fields, " "),
	}

	if err := parseCronField(fields[0], 0, 59, false, func(v int) { expr.minutes[v] = true }); err != nil {
		return nil, fmt.Errorf("kolom menit tidak valid: %w", err)
	}
	if err := parseCronField(fields[1], 0, 23, false, func(v int) { expr.hours[v] = true }); err != nil {
		return nil, fmt.Errorf("kolom jam tidak valid: %w", err)
	}
	if err := parseCronField(fields[2], 1, 31, false, func(v int) { expr.daysOfMonth[v] = true }); err != nil {
		return nil, fmt.Errorf("kolom tanggal tidak valid: %w", err)
	}
	if err := parseCronField(fields[3], 1, 12, false, func(v int) { expr.months[v] = true }); err != nil {
		return nil, fmt.Errorf("kolom bulan tidak valid: %w", err)
	}
	if err := parseCronField(fields[4], 0, 7, true, func(v int) {
		if v == 7 {
			v = 0
		}
		expr.daysOfWeek[v] = true
	}); err != nil {
		return nil, fmt.Errorf("kolom hari tidak valid: %w", err)
	}

	return expr, nil
}

func (e *CronExpr) Normalized() string {
	return e.normalized
}

func (e *CronExpr) Matches(t time.Time) bool {
	lt := t.In(cronWIBLocation)
	if !e.minutes[lt.Minute()] || !e.hours[lt.Hour()] || !e.months[int(lt.Month())] {
		return false
	}
	domMatch := e.daysOfMonth[lt.Day()]
	dowMatch := e.daysOfWeek[int(lt.Weekday())]
	if !e.domWildcard && !e.dowWildcard {
		return domMatch || dowMatch
	}
	return domMatch && dowMatch
}

func (e *CronExpr) ValidateMinInterval(minMinutes int) error {
	if minMinutes <= 1 {
		return nil
	}
	mins := make([]int, 0, 60)
	for m := 0; m < 60; m++ {
		if e.minutes[m] {
			mins = append(mins, m)
		}
	}
	if len(mins) <= 1 {
		return nil
	}
	for i := 0; i < len(mins)-1; i++ {
		if mins[i+1]-mins[i] < minMinutes {
			return fmt.Errorf("interval minimal untuk perintah ini adalah %d menit", minMinutes)
		}
	}
	if (mins[0]+60)-mins[len(mins)-1] < minMinutes {
		return fmt.Errorf("interval minimal untuk perintah ini adalah %d menit", minMinutes)
	}
	return nil
}

func ValidateCronScheduleForCommand(raw, commandType string) (*CronExpr, error) {
	expr, err := ParseCronExpr(raw)
	if err != nil {
		return nil, err
	}
	if commandType != store.CronCommandLaravelSchedule {
		if err := expr.ValidateMinInterval(5); err != nil {
			return nil, err
		}
	}
	return expr, nil
}

func parseCronField(field string, minVal, maxVal int, isDOW bool, set func(int)) error {
	if field == "" {
		return fmt.Errorf("kolom kosong")
	}
	parts := strings.Split(field, ",")
	for _, part := range parts {
		if part == "" {
			return fmt.Errorf("daftar mengandung elemen kosong")
		}
		if err := parseCronPart(part, minVal, maxVal, isDOW, set); err != nil {
			return err
		}
	}
	return nil
}

func parseCronPart(part string, minVal, maxVal int, isDOW bool, set func(int)) error {
	step := 1
	rangeExpr := part
	if strings.Contains(part, "/") {
		base, stepStr, ok := strings.Cut(part, "/")
		if !ok || base == "" || stepStr == "" || strings.Contains(stepStr, "/") {
			return fmt.Errorf("format langkah %q tidak valid", part)
		}
		parsedStep, err := strconv.Atoi(stepStr)
		if err != nil || parsedStep <= 0 {
			return fmt.Errorf("nilai langkah %q harus berupa angka positif", stepStr)
		}
		step = parsedStep
		rangeExpr = base
	}

	if rangeExpr == "*" {
		end := maxVal
		if isDOW {
			end = 6
		}
		for v := minVal; v <= end; v += step {
			set(v)
		}
		return nil
	}

	if strings.Contains(rangeExpr, "-") {
		startStr, endStr, ok := strings.Cut(rangeExpr, "-")
		if !ok || startStr == "" || endStr == "" || strings.Contains(endStr, "-") {
			return fmt.Errorf("format rentang %q tidak valid", rangeExpr)
		}
		start, err := parseBoundedInt(startStr, minVal, maxVal)
		if err != nil {
			return err
		}
		end, err := parseBoundedInt(endStr, minVal, maxVal)
		if err != nil {
			return err
		}
		if start > end {
			return fmt.Errorf("awal rentang %d melebihi akhir %d", start, end)
		}
		for v := start; v <= end; v += step {
			set(v)
		}
		return nil
	}

	// Reject bare "a/n" (step without wildcard or range).
	if strings.Contains(part, "/") {
		return fmt.Errorf("langkah hanya didukung pada * atau rentang a-b, bukan %q", part)
	}

	val, err := parseBoundedInt(rangeExpr, minVal, maxVal)
	if err != nil {
		return err
	}
	set(val)
	return nil
}

func parseBoundedInt(raw string, minVal, maxVal int) (int, error) {
	if raw == "" {
		return 0, fmt.Errorf("angka kosong")
	}
	for i := 0; i < len(raw); i++ {
		if raw[i] < '0' || raw[i] > '9' {
			return 0, fmt.Errorf("nilai %q bukan angka yang valid", raw)
		}
	}
	v, err := strconv.Atoi(raw)
	if err != nil {
		return 0, fmt.Errorf("nilai %q tidak valid", raw)
	}
	if v < minVal || v > maxVal {
		return 0, fmt.Errorf("nilai %d di luar rentang %d-%d", v, minVal, maxVal)
	}
	return v, nil
}
