package service

import (
	"testing"
	"time"

	"hostpanel/internal/store"
)

func TestParseCronExprAndMatch(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string
		expr string
		at   time.Time
		want bool
	}{
		{
			name: "every minute",
			expr: "* * * * *",
			at:   time.Date(2026, 12, 25, 10, 37, 0, 0, CronWIBLocation()),
			want: true,
		},
		{
			name: "every 5 minutes match",
			expr: "*/5 * * * *",
			at:   time.Date(2026, 12, 25, 10, 15, 0, 0, CronWIBLocation()),
			want: true,
		},
		{
			name: "every 5 minutes miss",
			expr: "*/5 * * * *",
			at:   time.Date(2026, 12, 25, 10, 16, 0, 0, CronWIBLocation()),
			want: false,
		},
		{
			name: "every 15 minutes",
			expr: "*/15 * * * *",
			at:   time.Date(2026, 12, 25, 8, 45, 0, 0, CronWIBLocation()),
			want: true,
		},
		{
			name: "hourly",
			expr: "0 * * * *",
			at:   time.Date(2026, 12, 25, 14, 0, 0, 0, CronWIBLocation()),
			want: true,
		},
		{
			name: "daily 00:00 WIB from 17:00 UTC previous day",
			expr: "0 0 * * *",
			at:   time.Date(2026, 12, 24, 17, 0, 0, 0, time.UTC),
			want: true,
		},
		{
			name: "daily 00:00 WIB does not match 00:00 UTC",
			expr: "0 0 * * *",
			at:   time.Date(2026, 12, 25, 0, 0, 0, 0, time.UTC),
			want: false,
		},
		{
			name: "weekly monday 00:00 WIB",
			expr: "0 0 * * 1",
			at:   time.Date(2026, 12, 28, 0, 0, 0, 0, CronWIBLocation()),
			want: true,
		},
		{
			name: "dow 7 matches sunday",
			expr: "0 9 * * 7",
			at:   time.Date(2026, 12, 27, 9, 0, 0, 0, CronWIBLocation()),
			want: true,
		},
		{
			name: "dow range 5-7 covers fri sat sun",
			expr: "0 12 * * 5-7",
			at:   time.Date(2026, 12, 27, 12, 0, 0, 0, CronWIBLocation()),
			want: true,
		},
		{
			name: "stepped range 10-20/5",
			expr: "10-20/5 * * * *",
			at:   time.Date(2026, 12, 25, 12, 15, 0, 0, CronWIBLocation()),
			want: true,
		},
		{
			name: "comma list",
			expr: "0,15,30,45 9,17 * * *",
			at:   time.Date(2026, 12, 25, 17, 30, 0, 0, CronWIBLocation()),
			want: true,
		},
		{
			name: "dom and dow OR semantics",
			expr: "0 0 1 * 1",
			at:   time.Date(2026, 12, 28, 0, 0, 0, 0, CronWIBLocation()),
			want: true,
		},
		{
			name: "leap day matches 29 feb",
			expr: "0 0 29 2 *",
			at:   time.Date(2028, 2, 29, 0, 0, 0, 0, CronWIBLocation()),
			want: true,
		},
		{
			name: "leap day does not match 28 feb",
			expr: "0 0 29 2 *",
			at:   time.Date(2027, 2, 28, 0, 0, 0, 0, CronWIBLocation()),
			want: false,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			expr, err := ParseCronExpr(tc.expr)
			if err != nil {
				t.Fatalf("ParseCronExpr(%q) unexpected error: %v", tc.expr, err)
			}
			if got := expr.Matches(tc.at); got != tc.want {
				t.Fatalf("Matches(%v) for %q = %v, want %v", tc.at, tc.expr, got, tc.want)
			}
		})
	}
}

func TestParseCronExprInvalid(t *testing.T) {
	t.Parallel()

	invalid := []string{
		"",
		"* * * *",
		"* * * * * *",
		"60 * * * *",
		"* 24 * * *",
		"* * 0 * *",
		"* * 32 * *",
		"* * * 0 *",
		"* * * 13 *",
		"* * * * 8",
		"*/0 * * * *",
		"*/-5 * * * *",
		"10-5 * * * *",
		"5/2 * * * *",
		"1,,2 * * * *",
		"abc * * * *",
	}
	for _, raw := range invalid {
		if _, err := ParseCronExpr(raw); err == nil {
			t.Errorf("ParseCronExpr(%q) expected error, got nil", raw)
		}
	}
}

func TestValidateCronScheduleForCommand(t *testing.T) {
	t.Parallel()

	tooFrequent := []string{
		"* * * * *",
		"*/1 * * * *",
		"*/2 * * * *",
		"*/3 * * * *",
		"*/4 * * * *",
		"1,2,3 * * * *",
		"0,58 * * * *",
	}

	for _, raw := range tooFrequent {
		if _, err := ValidateCronScheduleForCommand(raw, store.CronCommandLaravelSchedule); err != nil {
			t.Errorf("laravel_schedule should allow %q, got error: %v", raw, err)
		}
		if _, err := ValidateCronScheduleForCommand(raw, store.CronCommandCI4Spark); err == nil {
			t.Errorf("ci4_spark should reject %q", raw)
		}
		if _, err := ValidateCronScheduleForCommand(raw, store.CronCommandPHPScript); err == nil {
			t.Errorf("php_script should reject %q", raw)
		}
	}

	allowed := []string{
		"*/5 * * * *",
		"*/15 * * * *",
		"0 * * * *",
		"0 0 * * *",
		"0 0 * * 1",
		"5,10,15,20 * * * *",
		"0,55 * * * *",
	}
	for _, raw := range allowed {
		for _, cmd := range []string{store.CronCommandLaravelSchedule, store.CronCommandCI4Spark, store.CronCommandPHPScript} {
			if _, err := ValidateCronScheduleForCommand(raw, cmd); err != nil {
				t.Errorf("%s should allow %q, got error: %v", cmd, raw, err)
			}
		}
	}
}
