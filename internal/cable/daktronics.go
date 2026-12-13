package cable

import (
	"bytes"
	"strconv"
	"strings"
)

const hexUpper = "0123456789ABCDEF"

var dakHeader = []byte("004210")

// Daktronics is the All Sport 5000's real-time data (RTD) output:
//
//	SYN "00000000" SOH "004210" offset(4) STX data EOT checksum(2 hex) ETB
//
// Each frame writes its data into one buffer at the zero-based offset, and
// the console sends only what changed. Fields are read at the manual's
// one-based positions (ED-12483).
type Daktronics struct {
	buf [1024]byte
}

const (
	syn = 0x16
	soh = 0x01
	stx = 0x02
	etx = 0x03
	eot = 0x04
	etb = 0x17
)

// NewDaktronics returns a protocol with a blank buffer.
func NewDaktronics() *Daktronics {
	d := &Daktronics{}
	for i := range d.buf {
		d.buf[i] = ' '
	}
	return d
}

func (*Daktronics) Name() string { return "daktronics" }
func (*Daktronics) Baud() int    { return 19200 }

func (*Daktronics) Split(buf []byte) (frames [][]byte, rest []byte) {
	for {
		i := bytes.IndexByte(buf, syn)
		if i < 0 {
			return frames, nil
		}
		for i+1 < len(buf) && buf[i+1] == syn { // sync idle
			i++
		}
		buf = buf[i:]
		j := bytes.IndexByte(buf, etb)
		if j < 0 {
			return frames, keep(buf)
		}
		if k := bytes.LastIndexByte(buf[:j], syn); k > 0 { // a stray SYN before the frame's own
			buf, j = buf[k:], j-k
		}
		if f := buf[:j+1]; dakValid(f) {
			frames = append(frames, append([]byte(nil), f...))
		}
		buf = buf[j+1:]
	}
}

// dakValid checks the sum of every byte after SYN up to EOT against the
// two hex digits after EOT.
func dakValid(f []byte) bool {
	e := bytes.IndexByte(f, eot)
	if e < 1 || e+3 != len(f)-1 {
		return false
	}
	var sum byte
	for _, b := range f[1 : e+1] {
		sum += b
	}
	return f[e+1] == hexUpper[sum>>4] && f[e+2] == hexUpper[sum&0x0f]
}

func (d *Daktronics) Decode(f []byte, sport string, vals map[string]string) bool {
	d.write(f)
	switch sport {
	case "basketball":
		d.shared(vals)
		vals["clock"] = clockBytes(d.fieldBytes(1, 5))
		vals["home_fouls"], vals["away_fouls"] = scoreBytes(d.fieldBytes(236, 2)), scoreBytes(d.fieldBytes(238, 2))
		vals["shot_clock"] = shotBytes(d.fieldBytes(201, 8))
	case "volleyball":
		d.shared(vals)
		vals["home_sets"], vals["away_sets"] = scoreBytes(d.fieldBytes(215, 2)), scoreBytes(d.fieldBytes(217, 2))
		switch {
		case d.buf[200] == '<':
			vals["serve"] = "home"
		case d.buf[207] == '>':
			vals["serve"] = "away"
		default:
			vals["serve"] = ""
		}
	default:
		return false
	}
	vals["sport"] = sport
	return true
}

// write copies a data frame into the buffer; other frames carry nothing.
func (d *Daktronics) write(f []byte) {
	s := bytes.IndexByte(f, soh)
	if s < 0 {
		return
	}
	xRel := bytes.IndexByte(f[s+1:], stx)
	if xRel < 0 {
		return
	}
	x := s + 1 + xRel
	eRel := bytes.IndexByte(f[x+1:], eot)
	if eRel < 0 {
		return
	}
	e := x + 1 + eRel
	head := f[s+1 : x]
	if len(head) != 10 || !bytes.HasPrefix(head, dakHeader) {
		return
	}
	off, ok := parseNonNegInt(head[6:])
	if !ok || off >= len(d.buf) { // Atoi takes a sign: "-001" is rejected
		return
	}
	copy(d.buf[off:], f[x+1:e])
}

func parseNonNegInt(b []byte) (int, bool) {
	if len(b) == 0 {
		return 0, false
	}
	if b[0] == '+' {
		b = b[1:]
		if len(b) == 0 {
			return 0, false
		}
	}
	n := 0
	for _, c := range b {
		if c < '0' || c > '9' {
			return 0, false
		}
		n = n*10 + int(c-'0')
	}
	return n, true
}

func (d *Daktronics) shared(vals map[string]string) {
	vals["home"], vals["away"] = scoreBytes(d.fieldBytes(108, 4)), scoreBytes(d.fieldBytes(112, 4))
	vals["period"] = trimASCIIString(d.fieldBytes(142, 2))
}

// fieldBytes is n bytes at the manual's one-based item.
func (d *Daktronics) fieldBytes(item, n int) []byte {
	return d.buf[item-1 : item-1+n]
}

// shot is the shot clock's "mm:ss" (or "ss.t") as seconds: "24", "4.5", "".
func shot(s string) string {
	s = strings.TrimSpace(s)
	if strings.Contains(s, ".") {
		s = strings.TrimPrefix(strings.TrimPrefix(s, "00:"), "0:")
		for len(s) > 1 && s[0] == '0' && s[1] != '.' {
			s = s[1:]
		}
		return s
	}
	if m, sec, ok := strings.Cut(s, ":"); ok {
		mins, _ := strconv.Atoi(strings.TrimSpace(m))
		n, err := strconv.Atoi(sec)
		if err != nil {
			return ""
		}
		return itoaFast(mins*60 + n)
	}
	return seconds(s)
}

func shotBytes(b []byte) string {
	b = trimASCIIBytes(b)
	if len(b) == 0 {
		return ""
	}
	if bytes.IndexByte(b, '.') >= 0 {
		if bytes.HasPrefix(b, []byte("00:")) {
			b = b[3:]
		} else if bytes.HasPrefix(b, []byte("0:")) {
			b = b[2:]
		}
		for len(b) > 1 && b[0] == '0' && b[1] != '.' {
			b = b[1:]
		}
		return string(b)
	}
	if i := bytes.IndexByte(b, ':'); i >= 0 {
		mins, _ := parseSignedIntBytes(trimASCIIBytes(b[:i]))
		n, ok := parseSignedIntBytes(b[i+1:])
		if !ok {
			return ""
		}
		return itoaFast(mins*60 + n)
	}
	return secondsBytes(b)
}
