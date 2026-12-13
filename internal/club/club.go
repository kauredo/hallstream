// Package club holds what the club profile derives: the on-air colours that
// come from the club's two colours, the sports a club can pick, and its time zone.
package club

import (
	"fmt"
	"maps"
	"math"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
	_ "time/tzdata" // Windows has no zone database
)

// The colours of a club that has not set its own: a slate blue and the
// Hallstream ink, both with white text well over 4.5:1.
const (
	DefaultPrimary   = "#2F4B7C"
	DefaultSecondary = "#1C1A17"
)

// Sport is one sport a club can pick. Only Active ones work; an inactive one
// is listed in the panel as coming soon. All five are active today.
type Sport struct {
	ID     string
	Name   string // BASQUETEBOL
	Short  string // the word on air: BASKET
	Active bool
}

var Sports = []Sport{
	{"basketball", "BASQUETEBOL", "BASKET", true},
	{"futsal", "FUTSAL", "FUTSAL", true},
	{"handball", "ANDEBOL", "ANDEBOL", true},
	{"volleyball", "VOLEIBOL", "VOLEIBOL", true},
	{"soccer", "FUTEBOL", "FUTEBOL", true},
}

// SportOf finds a sport by its id.
func SportOf(id string) (Sport, bool) {
	for _, s := range Sports {
		if s.ID == id {
			return s, true
		}
	}
	return Sport{}, false
}

// Hex returns s as "#RRGGBB" when it is a "#RGB" or "#RRGGBB" colour.
func Hex(s string) (string, bool) {
	c, ok := parse(s)
	if !ok {
		return "", false
	}
	return c.hex(), true
}

type themeEntry struct {
	primary, secondary string
	theme              map[string]string
}

var lastTheme atomic.Pointer[themeEntry]

// Theme is the overlay's colour set, keyed by CSS custom property name
// without the dashes. The old red family (red, kit, blood, ink, red-hi,
// red-lo, red-text, tint, tint-dim) comes from primary, navy from secondary,
// and on-red and on-kit are white or ink, whichever reads better. The -rgb
// keys are "r,g,b" for rgba(). A colour that is not one falls back to the
// default.
func Theme(primary, secondary string) map[string]string {
	if e := lastTheme.Load(); e != nil && e.primary == primary && e.secondary == secondary {
		return maps.Clone(e.theme)
	}
	p, ok := parse(primary)
	if !ok {
		p, _ = parse(DefaultPrimary)
	}
	s, ok := parse(secondary)
	if !ok {
		s, _ = parse(DefaultSecondary)
	}
	h, sat, l := p.hsl()
	ink := hsl(h, math.Min(sat, 0.6), 0.05)
	kit := hsl(h, sat, l*0.72)
	navy := darken(s, white, 12)
	hi := lighten(p, ink)
	// A dark club colour has no room to step deeper, so a style that layers
	// tones of it steps lighter instead: lift is one step up, lift-2 two.
	// Each comes back towards the club colour until its text reads at 4.5:1.
	up := func(by float64) rgb {
		for ; by > 0; by -= 0.01 {
			c := hsl(h, sat, math.Min(l+by, 0.7))
			if contrast(c, on(c, ink)) >= 4.5 {
				return c
			}
		}
		return p
	}
	lift, lift2 := up(0.11), up(0.2)
	tone := "mid"
	switch {
	case l < 0.25:
		tone = "dark"
	case on(p, ink) == ink:
		tone = "light" // dark text on the club colour
	}
	out := map[string]string{
		"lift":      lift.hex(),
		"on-lift":   on(lift, ink).hex(),
		"lift-2":    lift2.hex(),
		"on-lift-2": on(lift2, ink).hex(),
		// tone is dark, mid or light; the overlay puts it on <html data-club-tone>.
		"tone":     tone,
		"red":      p.hex(),
		"on-red":   on(p, ink).hex(),
		"kit":      kit.hex(),
		"on-kit":   on(kit, ink).hex(),
		"blood":    darken(hsl(h, sat, math.Min(l*0.45, 0.2)), white, 7).hex(),
		"ink":      ink.hex(),
		"navy":     navy.hex(),
		"red-hi":   hi.hex(),
		"red-lo":   lighten(p, navy).hex(),
		"red-text": darken(p, white, 4.5).hex(),
		"tint":     hsl(h, sat, math.Min(l, 0.38)).hex(),
		"tint-dim": hsl(h, sat, math.Min(l, 0.345)).hex(),
		"red-rgb":  p.triplet(),
		"hi-rgb":   hi.triplet(),
		"ink-rgb":  ink.triplet(),
	}
	lastTheme.Store(&themeEntry{primary: primary, secondary: secondary, theme: out})
	return maps.Clone(out)
}

type rgb struct{ r, g, b float64 } // 0..255, whole numbers

var white = rgb{255, 255, 255}

func parse(s string) (rgb, bool) {
	s, ok := strings.CutPrefix(strings.TrimSpace(s), "#")
	if !ok {
		return rgb{}, false
	}
	if len(s) == 3 {
		s = string([]byte{s[0], s[0], s[1], s[1], s[2], s[2]})
	}
	if len(s) != 6 {
		return rgb{}, false
	}
	v, err := strconv.ParseUint(s, 16, 32)
	if err != nil {
		return rgb{}, false
	}
	return rgb{float64(v >> 16), float64(v >> 8 & 0xff), float64(v & 0xff)}, true
}

func (c rgb) hex() string {
	return fmt.Sprintf("#%02X%02X%02X", int(c.r), int(c.g), int(c.b))
}

func (c rgb) triplet() string {
	return fmt.Sprintf("%d,%d,%d", int(c.r), int(c.g), int(c.b))
}

// lum is the WCAG relative luminance.
func (c rgb) lum() float64 {
	lin := func(v float64) float64 {
		v /= 255
		if v <= 0.03928 {
			return v / 12.92
		}
		return math.Pow((v+0.055)/1.055, 2.4)
	}
	return 0.2126*lin(c.r) + 0.7152*lin(c.g) + 0.0722*lin(c.b)
}

func contrast(a, b rgb) float64 {
	x, y := a.lum(), b.lum()
	return (math.Max(x, y) + 0.05) / (math.Min(x, y) + 0.05)
}

// on is white text when it reaches 4.5:1 on bg, else whichever of white
// and dark reads better.
func on(bg, dark rgb) rgb {
	if w := contrast(white, bg); w >= 4.5 || w >= contrast(dark, bg) {
		return white
	}
	return dark
}

// darken lowers c's lightness until it reaches ratio against bg.
func darken(c, bg rgb, ratio float64) rgb {
	h, s, l := c.hsl()
	for ; l > 0; l -= 0.01 {
		if x := hsl(h, s, l); contrast(x, bg) >= ratio {
			return x
		}
	}
	return hsl(h, s, 0)
}

// lighten raises c's lightness until it reaches 5.5:1 against the dark bg,
// for small text on it.
func lighten(c, bg rgb) rgb {
	h, s, l := c.hsl()
	for ; l < 1; l += 0.01 {
		if x := hsl(h, s, l); contrast(x, bg) >= 5.5 {
			return x
		}
	}
	return white
}

func (c rgb) hsl() (h, s, l float64) {
	r, g, b := c.r/255, c.g/255, c.b/255
	hi, lo := math.Max(r, math.Max(g, b)), math.Min(r, math.Min(g, b))
	l = (hi + lo) / 2
	if hi == lo {
		return 0, 0, l
	}
	d := hi - lo
	if l > 0.5 {
		s = d / (2 - hi - lo)
	} else {
		s = d / (hi + lo)
	}
	switch hi {
	case r:
		h = math.Mod((g-b)/d+6, 6)
	case g:
		h = (b-r)/d + 2
	default:
		h = (r-g)/d + 4
	}
	return h / 6, s, l
}

// hsl builds a colour from hue, saturation and lightness (0..1), rounded to
// whole channels so the contrast checks see the colour that is written out.
func hsl(h, s, l float64) rgb {
	l = math.Max(0, math.Min(1, l))
	q := l + s - l*s
	if l < 0.5 {
		q = l * (1 + s)
	}
	p := 2*l - q
	ch := func(t float64) float64 {
		t = math.Mod(t+1, 1)
		var v float64
		switch {
		case t < 1.0/6:
			v = p + (q-p)*6*t
		case t < 0.5:
			v = q
		case t < 2.0/3:
			v = p + (q-p)*(2.0/3-t)*6
		default:
			v = p
		}
		return math.Round(v * 255)
	}
	return rgb{ch(h + 1.0/3), ch(h), ch(h - 1.0/3)}
}

// zones is each country's zone when the club picks none: the one most of its
// clubs play in. Countries with several (Brazil, Portugal's islands) pick
// theirs in Definições.
var zones = map[string]string{
	"PT": "Europe/Lisbon", "ES": "Europe/Madrid", "FR": "Europe/Paris", "LU": "Europe/Luxembourg",
	"CH": "Europe/Zurich", "BR": "America/Sao_Paulo", "AO": "Africa/Luanda", "CV": "Atlantic/Cape_Verde",
	"MZ": "Africa/Maputo", "GB": "Europe/London", "IE": "Europe/Dublin", "IT": "Europe/Rome",
	"DE": "Europe/Berlin", "BE": "Europe/Brussels", "NL": "Europe/Amsterdam", "US": "America/New_York",
}

// Zone is the club's time zone: zone when it names one Go knows, else the
// country's, else Lisbon. Fixture times typed or imported are read in it.
func Zone(zone, country string) *time.Location {
	for _, name := range []string{zone, zones[strings.ToUpper(country)], "Europe/Lisbon"} {
		if name == "" {
			continue
		}
		if l, err := time.LoadLocation(name); err == nil {
			return l
		}
	}
	return time.UTC
}
