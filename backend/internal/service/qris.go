package service

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
)

const (
	maxQRISPayloadLength = 512
	maxQRISAmountDigits  = 13
)

type qrisTLV struct {
	tag   string
	value string
}

// ComputeQRISCRC16 computes the EMVCo CRC-16/CCITT-FALSE checksum
// (polynomial 0x1021, initial value 0xFFFF) as 4 uppercase hex digits.
func ComputeQRISCRC16(input string) string {
	var crc uint16 = 0xFFFF
	for i := range len(input) {
		crc ^= uint16(input[i]) << 8
		for range 8 {
			if crc&0x8000 != 0 {
				crc = (crc << 1) ^ 0x1021
			} else {
				crc <<= 1
			}
		}
	}
	return fmt.Sprintf("%04X", crc)
}

func isTwoASCIIUpperDigits(s string) bool {
	return len(s) == 2 && s[0] >= '0' && s[0] <= '9' && s[1] >= '0' && s[1] <= '9'
}

func parseQRISTLVs(payload string) ([]qrisTLV, error) {
	if payload == "" {
		return nil, errors.New("empty QRIS payload")
	}
	var tlvs []qrisTLV
	i := 0
	for i < len(payload) {
		if i+4 > len(payload) {
			return nil, fmt.Errorf("truncated TLV header at offset %d", i)
		}
		tag := payload[i : i+2]
		lenStr := payload[i+2 : i+4]
		if !isTwoASCIIUpperDigits(tag) {
			return nil, fmt.Errorf("invalid TLV tag %q at offset %d", tag, i)
		}
		if !isTwoASCIIUpperDigits(lenStr) {
			return nil, fmt.Errorf("invalid TLV length %q for tag %s", lenStr, tag)
		}
		valLen, err := strconv.Atoi(lenStr)
		if err != nil || valLen < 1 || valLen > 99 {
			return nil, fmt.Errorf("invalid TLV length %q for tag %s", lenStr, tag)
		}
		i += 4
		if i+valLen > len(payload) {
			return nil, fmt.Errorf("TLV value for tag %s exceeds payload length", tag)
		}
		tlvs = append(tlvs, qrisTLV{
			tag:   tag,
			value: payload[i : i+valLen],
		})
		i += valLen
	}
	return tlvs, nil
}

// ValidateStaticQRIS validates an EMVCo Indonesian QRIS payload string and returns
// its trimmed form when valid.
func ValidateStaticQRIS(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", errors.New("QRIS payload is required")
	}
	if len(trimmed) > maxQRISPayloadLength {
		return "", fmt.Errorf("QRIS payload exceeds maximum length of %d characters", maxQRISPayloadLength)
	}
	for _, r := range trimmed {
		if r < 0x20 || r == 0x7F {
			return "", errors.New("QRIS payload must not contain control characters or newlines")
		}
	}

	tlvs, err := parseQRISTLVs(trimmed)
	if err != nil {
		return "", err
	}
	if len(tlvs) == 0 {
		return "", errors.New("QRIS payload contains no TLV fields")
	}

	last := tlvs[len(tlvs)-1]
	if last.tag != "63" || len(last.value) != 4 {
		return "", errors.New("QRIS payload must end with a 4-character CRC tag 63")
	}

	expectedCRC := ComputeQRISCRC16(trimmed[:len(trimmed)-4])
	if last.value != expectedCRC {
		return "", fmt.Errorf("QRIS CRC-16 mismatch: expected %s, got %s", expectedCRC, last.value)
	}

	var (
		hasTag00        bool
		tag00Val        string
		hasTag01        bool
		hasTag53        bool
		tag53Val        string
		hasTag54        bool
		hasTag58        bool
		tag58Val        string
		hasMerchantAcct bool
	)

	for idx, t := range tlvs {
		switch t.tag {
		case "00":
			if hasTag00 {
				return "", errors.New("duplicate QRIS tag 00")
			}
			hasTag00 = true
			tag00Val = t.value
		case "01":
			if hasTag01 {
				return "", errors.New("duplicate QRIS tag 01")
			}
			hasTag01 = true
			if t.value != "11" && t.value != "12" {
				return "", fmt.Errorf("invalid QRIS point of initiation method %q", t.value)
			}
		case "53":
			if hasTag53 {
				return "", errors.New("duplicate QRIS tag 53")
			}
			hasTag53 = true
			tag53Val = t.value
		case "54":
			if hasTag54 {
				return "", errors.New("duplicate QRIS tag 54")
			}
			hasTag54 = true
		case "58":
			if hasTag58 {
				return "", errors.New("duplicate QRIS tag 58")
			}
			hasTag58 = true
			tag58Val = t.value
		case "63":
			if idx != len(tlvs)-1 {
				return "", errors.New("QRIS CRC tag 63 must only appear at the end")
			}
		default:
			if t.tag >= "26" && t.tag <= "51" && t.value != "" {
				hasMerchantAcct = true
			}
		}
	}

	if !hasTag00 || tag00Val != "01" {
		return "", errors.New("QRIS payload format indicator tag 00 must be 01")
	}
	if !hasTag53 || tag53Val != "360" {
		return "", errors.New("QRIS transaction currency tag 53 must be 360 (IDR)")
	}
	if !hasTag58 || tag58Val != "ID" {
		return "", errors.New("QRIS country code tag 58 must be ID")
	}
	if !hasMerchantAcct {
		return "", errors.New("QRIS payload must contain a merchant account tag (26-51)")
	}

	return trimmed, nil
}

// BuildDynamicQRIS converts a validated QRIS payload into a dynamic payload
// with Point of Initiation Method 12 and exact IDR amount tag 54.
func BuildDynamicQRIS(staticPayload string, amountIDR int64) (string, error) {
	validated, err := ValidateStaticQRIS(staticPayload)
	if err != nil {
		return "", err
	}
	if amountIDR <= 0 {
		return "", errors.New("amountIDR must be greater than zero")
	}
	amountStr := strconv.FormatInt(amountIDR, 10)
	if len(amountStr) > maxQRISAmountDigits {
		return "", fmt.Errorf("amountIDR exceeds maximum %d digits", maxQRISAmountDigits)
	}

	tlvs, err := parseQRISTLVs(validated)
	if err != nil {
		return "", err
	}

	hasTag01 := false
	for _, t := range tlvs {
		if t.tag == "01" {
			hasTag01 = true
			break
		}
	}

	var b strings.Builder
	b.Grow(len(validated) + len(amountStr) + 10)

	for _, t := range tlvs {
		switch t.tag {
		case "63", "54":
			continue
		case "00":
			fmt.Fprintf(&b, "00%02d%s", len(t.value), t.value)
			if !hasTag01 {
				b.WriteString("010212")
			}
		case "01":
			b.WriteString("010212")
		case "53":
			fmt.Fprintf(&b, "53%02d%s", len(t.value), t.value)
			fmt.Fprintf(&b, "54%02d%s", len(amountStr), amountStr)
		default:
			fmt.Fprintf(&b, "%s%02d%s", t.tag, len(t.value), t.value)
		}
	}

	b.WriteString("6304")
	withoutCRC := b.String()
	result := withoutCRC + ComputeQRISCRC16(withoutCRC)

	return ValidateStaticQRIS(result)
}
