package service

import (
	"strings"
	"testing"
)

func makeTestQRIS(withoutCRC string) string {
	base := withoutCRC + "6304"
	return base + ComputeQRISCRC16(base)
}

func TestComputeQRISCRC16(t *testing.T) {
	t.Parallel()

	// Standard CRC-16/CCITT-FALSE test vector.
	if got := ComputeQRISCRC16("123456789"); got != "29B1" {
		t.Fatalf("ComputeQRISCRC16(\"123456789\") = %s, want 29B1", got)
	}

	payloadWithoutCRC := "00020101021126660014ID.CO.QRIS.WWW011893600523000000000102150000000000000010303UMI51440014ID.CO.QRIS.WWW0215ID10200000000010303UMI5204549953033605802ID5914HostPanel Test6007Jakarta6105123406304"
	crc := ComputeQRISCRC16(payloadWithoutCRC)
	if len(crc) != 4 || strings.ToUpper(crc) != crc {
		t.Fatalf("expected 4 uppercase hex digits, got %q", crc)
	}
	if _, err := ValidateStaticQRIS(payloadWithoutCRC + crc); err != nil {
		t.Fatalf("ValidateStaticQRIS() unexpected error: %v", err)
	}
}

func TestValidateStaticQRIS(t *testing.T) {
	t.Parallel()

	valid := makeTestQRIS("00020101021126330014ID.CO.QRIS.WWW0111936005230015204549953033605802ID5909HostPanel6007Jakarta")

	got, err := ValidateStaticQRIS("  " + valid + "  ")
	if err != nil {
		t.Fatalf("ValidateStaticQRIS(valid) error = %v", err)
	}
	if got != valid {
		t.Fatalf("ValidateStaticQRIS(valid) = %q, want %q", got, valid)
	}

	cases := []struct {
		name  string
		input string
	}{
		{name: "empty", input: "   "},
		{name: "too_long", input: valid + strings.Repeat("0", 513-len(valid))},
		{name: "control_char_newline", input: makeTestQRIS("00020101021126330014ID.CO.QRIS.WWW0111936005230015204549953033605802ID5910Host\nPanel6007Jakarta")},
		{name: "bad_crc", input: valid[:len(valid)-4] + "0000"},
		{name: "truncated_tlv", input: valid[:len(valid)-1]},
		{name: "trailing_garbage", input: valid + "99"},
		{name: "wrong_format_indicator", input: makeTestQRIS("00020201021126330014ID.CO.QRIS.WWW0111936005230015204549953033605802ID5909HostPanel6007Jakarta")},
		{name: "wrong_currency_840", input: makeTestQRIS("00020101021126330014ID.CO.QRIS.WWW0111936005230015204549953038405802ID5909HostPanel6007Jakarta")},
		{name: "wrong_country_US", input: makeTestQRIS("00020101021126330014ID.CO.QRIS.WWW0111936005230015204549953033605802US5909HostPanel6007Jakarta")},
		{name: "missing_merchant_tag", input: makeTestQRIS("0002010102115204549953033605802ID5909HostPanel6007Jakarta")},
		{name: "invalid_point_of_initiation", input: makeTestQRIS("00020101029926330014ID.CO.QRIS.WWW0111936005230015204549953033605802ID5909HostPanel6007Jakarta")},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			if _, err := ValidateStaticQRIS(tc.input); err == nil {
				t.Fatalf("expected error for %s, got nil", tc.name)
			}
		})
	}
}

func TestBuildDynamicQRIS(t *testing.T) {
	t.Parallel()

	static := makeTestQRIS("00020101021126330014ID.CO.QRIS.WWW0111936005230015204549953033605802ID5909HostPanel6007Jakarta")
	dynamic, err := BuildDynamicQRIS(static, 60000)
	if err != nil {
		t.Fatalf("BuildDynamicQRIS() error = %v", err)
	}
	if _, err := ValidateStaticQRIS(dynamic); err != nil {
		t.Fatalf("dynamic QRIS failed validation: %v", err)
	}

	tlvs, err := parseQRISTLVs(dynamic)
	if err != nil {
		t.Fatalf("parseQRISTLVs(dynamic) error = %v", err)
	}
	var tag01, tag54 string
	for _, tlv := range tlvs {
		if tlv.tag == "01" {
			tag01 = tlv.value
		}
		if tlv.tag == "54" {
			tag54 = tlv.value
		}
	}
	if tag01 != "12" {
		t.Fatalf("tag 01 = %q, want 12", tag01)
	}
	if tag54 != "60000" {
		t.Fatalf("tag 54 = %q, want 60000", tag54)
	}

	// Pre-existing tag 54 should be replaced cleanly without duplicates.
	withOldAmount := makeTestQRIS("00020101021126330014ID.CO.QRIS.WWW0111936005230015204549953033605405100005802ID5909HostPanel6007Jakarta")
	replaced, err := BuildDynamicQRIS(withOldAmount, 125000)
	if err != nil {
		t.Fatalf("BuildDynamicQRIS(withOldAmount) error = %v", err)
	}
	tlvsReplaced, err := parseQRISTLVs(replaced)
	if err != nil {
		t.Fatalf("parseQRISTLVs(replaced) error = %v", err)
	}
	count54 := 0
	var got54 string
	for _, tlv := range tlvsReplaced {
		if tlv.tag == "54" {
			count54++
			got54 = tlv.value
		}
	}
	if count54 != 1 || got54 != "125000" {
		t.Fatalf("expected single tag 54 = 125000, got count=%d val=%q", count54, got54)
	}

	// Static QRIS without tag 01 gets tag 01 = 12 inserted automatically.
	noTag01 := makeTestQRIS("00020126330014ID.CO.QRIS.WWW0111936005230015204549953033605802ID5909HostPanel6007Jakarta")
	withTag01, err := BuildDynamicQRIS(noTag01, 20000)
	if err != nil {
		t.Fatalf("BuildDynamicQRIS(noTag01) error = %v", err)
	}
	if !strings.Contains(withTag01, "000201010212") || !strings.Contains(withTag01, "540520000") {
		t.Fatalf("expected tag 01=12 and tag 54=20000 in %q", withTag01)
	}

	// Non-positive amount must fail.
	if _, err := BuildDynamicQRIS(static, 0); err == nil {
		t.Fatal("expected error for amountIDR=0, got nil")
	}
}
