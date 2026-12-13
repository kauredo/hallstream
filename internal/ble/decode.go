package ble

import (
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

// Frame layout taken from the SL Live Stream Android app v1.8
// (MainActivity.displayData). Every notification is 20 bytes and the first
// byte says what it holds.

var (
	byteStr   [256]string
	asciiChar [128]string
)

func init() {
	for i := range byteStr {
		byteStr[i] = strconv.Itoa(i)
	}
	for i := range asciiChar {
		asciiChar[i] = string(byte(i))
	}
}

var sports = map[byte]string{
	'1': "hockey", // minute-based exclusion timers
	'3': "basketball",
	'6': "net", // sets, no games
	'7': "timer",
	'8': "timer",
	'9': "tennis",
	';': "volleyball",
	'=': "handball",
}

func isNet(sport string) bool {
	return sport == "net" || sport == "tennis" || sport == "volleyball"
}

func isASCIISpace(b byte) bool {
	return b == ' ' || b == '\t' || b == '\n' || b == '\v' || b == '\f' || b == '\r'
}

func trimASCIIBytes(b []byte) ([]byte, bool) {
	for len(b) > 0 && isASCIISpace(b[0]) {
		b = b[1:]
	}
	for len(b) > 0 && isASCIISpace(b[len(b)-1]) {
		b = b[:len(b)-1]
	}
	if len(b) > 0 && (b[0] >= utf8.RuneSelf || b[len(b)-1] >= utf8.RuneSelf) {
		return b, false
	}
	return b, true
}

func text(f []byte, start, n int) string {
	b, ascii := trimASCIIBytes(f[start : start+n])
	if !ascii {
		return strings.TrimSpace(string(b))
	}
	if len(b) == 0 {
		return ""
	}
	if len(b) == 1 {
		return asciiChar[b[0]]
	}
	return string(b)
}

// teamName decodes bytes 1..18: nine UTF-16 big-endian characters.
func teamName(f []byte) string {
	var units [9]uint16
	for i := range units {
		units[i] = uint16(f[1+2*i])<<8 | uint16(f[2+2*i])
	}
	var buf [36]byte
	out := buf[:0]
	for i := 0; i < len(units); i++ {
		u := units[i]
		var r rune
		if utf16.IsSurrogate(rune(u)) && i+1 < len(units) {
			r = utf16.DecodeRune(rune(u), rune(units[i+1]))
			if r != utf8.RuneError {
				i++
			}
		} else if utf16.IsSurrogate(rune(u)) {
			r = utf8.RuneError
		} else {
			r = rune(u)
		}
		out = utf8.AppendRune(out, r)
	}
	for len(out) > 0 && (out[0] == ' ' || out[0] == 0) {
		out = out[1:]
	}
	for len(out) > 0 && (out[len(out)-1] == ' ' || out[len(out)-1] == 0) {
		out = out[:len(out)-1]
	}
	return string(out)
}

func clock(f []byte) string {
	sep := byte(':')
	if f[4] == ' ' { // under a minute the box sends seconds and tenths
		sep = '.'
	}
	a, okA := trimASCIIBytes(f[1:3])
	b, okB := trimASCIIBytes(f[3:5])
	if !okA || !okB {
		return text(f, 1, 2) + asciiChar[sep] + text(f, 3, 2)
	}
	var buf [5]byte
	n := copy(buf[:], a)
	buf[n] = sep
	n++
	n += copy(buf[n:], b)
	return string(buf[:n])
}

// Decode updates state (field name -> text) from one 20-byte frame.
func Decode(f []byte, state map[string]string) {
	if len(f) < 20 {
		return
	}
	switch f[0] {
	case 'w':
		state["home_name"] = teamName(f)
		return
	case 'b':
		state["away_name"] = teamName(f)
		return
	case 't': // new match
		state["home"] = ""
		state["away"] = ""
		state["clock"] = ""
		state["period"] = ""
		state["shot_clock"] = ""
		return
	case 'c': // box info: P = Pro, anything else = Lite
		if f[1] == 'P' {
			state["box_type"] = "Pro"
		} else {
			state["box_type"] = "Lite"
		}
		return
	}

	sport, ok := sports[f[0]]
	if !ok {
		return
	}
	state["sport"] = sport

	if isNet(sport) {
		state["home"], state["away"] = byteStr[f[5]], byteStr[f[6]]
		if f[5] == 100 { // advantage
			state["home"], state["away"] = "A", ""
		}
		if f[6] == 100 {
			state["home"], state["away"] = "", "A"
		}
		state["home_sets"], state["away_sets"] = text(f, 9, 1), text(f, 10, 1)
		switch f[19] {
		case '1':
			state["serve"] = "home"
		case '2', '3':
			state["serve"] = "away"
		default:
			state["serve"] = ""
		}
		if sport == "tennis" {
			state["home_games"], state["away_games"] = byteStr[f[7]], byteStr[f[8]]
		}
		return
	}

	state["clock"] = clock(f)
	state["home"], state["away"] = byteStr[f[5]], byteStr[f[6]]
	state["period"] = text(f, 7, 1)
	if sport == "basketball" {
		state["home_fouls"], state["away_fouls"] = byteStr[f[9]], byteStr[f[10]]
		if f[16] >= 64 && f[16] <= 73 { // shot clock under 10s, with tenths
			var buf [3]byte
			buf[0], buf[1], buf[2] = f[15], '.', f[16]-16
			state["shot_clock"] = string(buf[:])
		} else {
			state["shot_clock"] = text(f, 15, 2)
		}
	}
}
