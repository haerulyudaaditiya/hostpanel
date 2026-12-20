package service

import (
	"math"
	"testing"
)

func TestProcParsers(t *testing.T) {
	t.Parallel()

	s1, err := parseProcStat("cpu  1000 100 300 8000 600 0 0 0 0 0\ncpu0 500 50 150 4000 300 0 0 0 0 0\n")
	if err != nil {
		t.Fatalf("parseProcStat(1): %v", err)
	}
	s2, err := parseProcStat("cpu  1250 100 350 8600 700 0 0 0 0 0\n")
	if err != nil {
		t.Fatalf("parseProcStat(2): %v", err)
	}
	// total delta = 11000 - 10000 = 1000; idle delta = (8600+700)-(8000+600) = 700; busy = 300 -> 30.0%
	pct := computeCPUPercent(s1, s2)
	if math.Abs(pct-30.0) > 0.01 {
		t.Fatalf("computeCPUPercent = %.2f, want 30.0", pct)
	}
	if zero := computeCPUPercent(s2, s1); zero != 0 {
		t.Fatalf("reverse sample computeCPUPercent = %.2f, want 0", zero)
	}

	load, err := parseProcLoadAvg("0.42 0.85 1.15 2/198 4321\n")
	if err != nil {
		t.Fatalf("parseProcLoadAvg: %v", err)
	}
	if load.One != 0.42 || load.Five != 0.85 || load.Fifteen != 1.15 {
		t.Fatalf("unexpected LoadAvg: %+v", load)
	}

	ram, err := parseProcMemInfo("MemTotal:       4096000 kB\nMemFree:         512000 kB\nMemAvailable:   1024000 kB\n")
	if err != nil {
		t.Fatalf("parseProcMemInfo: %v", err)
	}
	if ram.TotalBytes != 4096000*1024 || ram.AvailableBytes != 1024000*1024 || ram.UsedBytes != 3072000*1024 || math.Abs(ram.Percent-75.0) > 0.01 {
		t.Fatalf("unexpected RAMMetrics: %+v", ram)
	}

	uptime, err := parseProcUptime("123456.78 987654.32\n")
	if err != nil {
		t.Fatalf("parseProcUptime: %v", err)
	}
	if uptime != 123456 {
		t.Fatalf("parseProcUptime = %d, want 123456", uptime)
	}
}
