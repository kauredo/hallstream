// Package i18n holds every word the program shows or writes:
// web/i18n/<lang>.json, a flat map of dotted keys to strings with {name}
// placeholders. pt.json is the source and the fallback: a language without a
// file, or a key a language lacks, reads the Portuguese.
package i18n

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"path"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/kauredo/hallstream/web"
)

// Default is the language of the source file, web/i18n/pt.json.
const Default = "pt"

type catalog struct {
	lang      string
	words     map[string]string // pt with the language's own words over it
	jsonOnce  sync.Once
	wordsJSON []byte
	jsonErr   error
}

var (
	baseOnce   sync.Once
	base       map[string]string
	cur        atomic.Pointer[catalog]
	langsOnce  sync.Once
	langsCache []Language
)

func load(lang string) (map[string]string, error) {
	b, err := web.FS.ReadFile("i18n/" + lang + ".json")
	if err != nil {
		return nil, err
	}
	m := map[string]string{}
	if err := json.Unmarshal(b, &m); err != nil {
		return nil, fmt.Errorf("i18n/%s.json: %w", lang, err)
	}
	return m, nil
}

func portuguese() map[string]string {
	baseOnce.Do(func() {
		m, err := load(Default)
		if err != nil {
			// The test fails on a broken pt.json; at run time keys show as they are.
			m = map[string]string{}
		}
		base = m
	})
	return base
}

func current() *catalog {
	if c := cur.Load(); c != nil {
		return c
	}
	c := &catalog{lang: Default, words: portuguese()}
	cur.CompareAndSwap(nil, c)
	return cur.Load()
}

var langName = regexp.MustCompile(`^[a-z]{2,3}(-[a-z0-9]{2,8})?$`)

// Clean is lang as settings.lang keeps it: lower case, Default when it is
// empty or not a language name.
func Clean(lang string) string {
	lang = strings.ToLower(strings.TrimSpace(lang))
	if !langName.MatchString(lang) {
		return Default
	}
	return lang
}

// SetLang switches to web/i18n/<lang>.json and returns the language in use:
// Default when that file is missing or broken.
func SetLang(lang string) string {
	lang = Clean(lang)
	words := portuguese()
	if lang != Default {
		own, err := load(lang)
		if err != nil {
			lang = Default
		} else {
			merged := make(map[string]string, len(words))
			for k, v := range words {
				merged[k] = v
			}
			for k, v := range own {
				merged[k] = v
			}
			words = merged
		}
	}
	cur.Store(&catalog{lang: lang, words: words})
	return lang
}

// Lang is the language in use.
func Lang() string { return current().lang }

// Language is a catalog the program ships: its code, and its name in its own
// words (the catalog's data.nome).
type Language struct {
	Code string `json:"code"`
	Name string `json:"name"`
}

// Languages is every web/i18n/<lang>.json, Portuguese first, then by code.
func Languages() []Language {
	langsOnce.Do(func() {
		files, _ := fs.Glob(web.FS, "i18n/*.json")
		var out []Language
		for _, f := range files {
			code := strings.TrimSuffix(path.Base(f), ".json")
			m, err := load(code)
			if err != nil || code != Clean(code) {
				continue
			}
			out = append(out, Language{Code: code, Name: m["data.nome"]})
		}
		sort.Slice(out, func(i, j int) bool {
			if (out[i].Code == Default) != (out[j].Code == Default) {
				return out[i].Code == Default
			}
			return out[i].Code < out[j].Code
		})
		langsCache = out
	})
	return slices.Clone(langsCache)
}

// Words is every key with its string in the language in use, for the browser.
// The map is shared: callers must not change it.
func Words() map[string]string { return current().words }

// WordsJSON returns the language in use with the cached JSON encoding of its
// Words(), both read from the same catalog so a SetLang in between can't pair
// one language's code with another's words. Callers must not modify the slice.
func WordsJSON() (string, []byte, error) {
	c := current()
	c.jsonOnce.Do(func() {
		c.wordsJSON, c.jsonErr = json.Marshal(c.words)
	})
	return c.lang, c.wordsJSON, c.jsonErr
}

var placeholder = regexp.MustCompile(`\{([a-zA-Z0-9_]+)\}`)

func isPlaceholderChar(b byte) bool {
	return b >= 'a' && b <= 'z' || b >= 'A' && b <= 'Z' || b >= '0' && b <= '9' || b == '_'
}

func formatArg(v any) string {
	switch x := v.(type) {
	case string:
		return x
	case int:
		return strconv.Itoa(x)
	case int64:
		return strconv.FormatInt(x, 10)
	default:
		return fmt.Sprint(v)
	}
}

func lookupArg(name string, args []any) (string, bool) {
	// Walk backwards so duplicate keys follow last-wins map semantics.
	n := len(args) &^ 1
	for i := n - 2; i >= 0; i -= 2 {
		if k, ok := args[i].(string); ok {
			if k == name {
				return formatArg(args[i+1]), true
			}
		} else if fmt.Sprint(args[i]) == name {
			return formatArg(args[i+1]), true
		}
	}
	return "", false
}

// T is the string for key with its placeholders filled from args, given as
// name, value pairs: T("log.porta", "porta", 8766). A value is written as
// fmt.Sprint writes it (an error as its message). A key nobody defined comes
// back as the key itself; a placeholder without a value stays as it is.
func T(key string, args ...any) string {
	s, ok := current().words[key]
	if !ok {
		return key
	}
	if len(args) < 2 {
		return s
	}
	first := strings.IndexByte(s, '{')
	if first < 0 {
		return s
	}
	var b strings.Builder
	b.Grow(len(s) + 16)
	i := 0
	for i < len(s) {
		rel := strings.IndexByte(s[i:], '{')
		if rel < 0 {
			b.WriteString(s[i:])
			break
		}
		open := i + rel
		b.WriteString(s[i:open])
		j := open + 1
		for j < len(s) && isPlaceholderChar(s[j]) {
			j++
		}
		if j > open+1 && j < len(s) && s[j] == '}' {
			if v, found := lookupArg(s[open+1:j], args); found {
				b.WriteString(v)
			} else {
				b.WriteString(s[open : j+1])
			}
			i = j + 1
			continue
		}
		b.WriteByte('{')
		i = open + 1
	}
	return b.String()
}

// Key is an error whose message is the string for that key, read each time
// it is shown. Being comparable, it serves as a sentinel for errors.Is.
type Key string

func (k Key) Error() string { return T(string(k)) }

// Err is an error with the message T(key, args...). It wraps every error
// among the values, so errors.Is and errors.As still find them.
func Err(key string, args ...any) error { return &message{key: key, args: args} }

type message struct {
	key  string
	args []any
}

func (m *message) Error() string { return T(m.key, m.args...) }

func (m *message) Unwrap() []error {
	var errs []error
	for i := 1; i < len(m.args); i += 2 {
		if e, ok := m.args[i].(error); ok {
			errs = append(errs, e)
		}
	}
	return errs
}
