package web

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/kauredo/hallstream/internal/i18n"
	"github.com/kauredo/hallstream/internal/store"
	assets "github.com/kauredo/hallstream/web"
)

// A language switch renames a club still called by the stand-in name to the new
// language's (handleSettings), so that name must pass checkClub, or the next
// save of Definições fails.
func TestStandInClubFitsEveryLanguage(t *testing.T) {
	defer i18n.SetLang(i18n.Default)
	for _, l := range i18n.Languages() {
		i18n.SetLang(l.Code)
		c := store.Club{Name: i18n.T("jogo.casa"), Short: i18n.T("jogo.casa_sigla"), Primary: "#2F4B7C", Secondary: "#1C1A17", Sport: "basketball", Country: "PT"}
		if err := checkClub(&c); err != nil {
			t.Errorf("%s: stand-in club %q/%q: %v", l.Code, c.Name, c.Short, err)
		}
	}
}

func TestWordsScript(t *testing.T) {
	s := newServerFiles(t, assets.FS)
	req := httptest.NewRequest("GET", "/i18n.js", nil)
	req.Host, req.RemoteAddr = "127.0.0.1:8765", "127.0.0.1:5000"
	w := httptest.NewRecorder()
	s.ServeHTTP(w, req)
	body := w.Body.String()
	if w.Code != 200 || !strings.HasPrefix(w.Header().Get("Content-Type"), "text/javascript") || w.Header().Get("Cache-Control") != "no-cache" {
		t.Fatalf("/i18n.js: %d %q %q", w.Code, w.Header().Get("Content-Type"), w.Header().Get("Cache-Control"))
	}
	// The first line sets the words; the second, window.HS_TZ (TestClubZone).
	first, _, _ := strings.Cut(body, "\n")
	js, ok := strings.CutPrefix(strings.TrimSpace(first), "window.I18N = ")
	if !ok || !strings.HasSuffix(js, ";") {
		t.Fatalf("/i18n.js does not set window.I18N: %.80q", body)
	}
	var words map[string]string
	if err := json.Unmarshal([]byte(strings.TrimSuffix(js, ";")), &words); err != nil {
		t.Fatal(err)
	}
	if words["overlay.final.titulo"] != "RESULTADO FINAL" {
		t.Errorf("overlay.final.titulo = %q", words["overlay.final.titulo"])
	}

	req = httptest.NewRequest("GET", "/i18n.js", nil) // Host example.com: another site's name
	w = httptest.NewRecorder()
	s.ServeHTTP(w, req)
	if w.Code != 403 {
		t.Errorf("/i18n.js with a foreign Host: %d, want 403", w.Code)
	}
}

func TestSettingsLang(t *testing.T) {
	s := newServerFiles(t, assets.FS)
	t.Cleanup(func() { i18n.SetLang(i18n.Default) })
	if got := s.Store.Settings().Lang; got != "pt" {
		t.Errorf("default lang = %q, want pt", got)
	}
	put := func(lang string) {
		t.Helper()
		set := s.Store.Settings()
		set.Lang = lang
		b, _ := json.Marshal(set)
		req := httptest.NewRequest("PUT", "/api/settings", strings.NewReader(string(b)))
		req.Host, req.RemoteAddr = "127.0.0.1:8765", "127.0.0.1:5000"
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		s.ServeHTTP(w, req)
		if w.Code != 200 {
			t.Fatalf("PUT lang %q: %d %s", lang, w.Code, w.Body)
		}
	}
	screenError := func() string {
		req := httptest.NewRequest("POST", "/api/screen", strings.NewReader(`{"screen":"xyz"}`))
		req.Host, req.RemoteAddr = "127.0.0.1:8765", "127.0.0.1:5000"
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		s.ServeHTTP(w, req)
		return w.Body.String()
	}
	for _, c := range []struct{ in, want string }{{"", "pt"}, {"EN", "en"}, {"../pt", "pt"}, {"xx", "xx"}} {
		put(c.in)
		if got := s.Store.Settings().Lang; got != c.want {
			t.Errorf("PUT lang %q saved %q, want %q", c.in, got, c.want)
		}
	}
	// No xx.json ships: the words stay Portuguese.
	if got := screenError(); !strings.Contains(got, "Ecrã desconhecido") {
		t.Errorf("error with lang xx: %s", got)
	}
	put("en")
	if got := screenError(); !strings.Contains(got, "Unknown screen") {
		t.Errorf("error with lang en: %s", got)
	}
}

// A club still named by the program takes the new language's stand-in name;
// a name the club typed stays.
func TestLangRenamesStandInClub(t *testing.T) {
	s := newServer(t)
	t.Cleanup(func() { i18n.SetLang(i18n.Default) })
	lang := func(l string) store.Club {
		t.Helper()
		set := s.Store.Settings()
		set.Lang = l
		var got store.Settings
		call(t, s, "PUT", "/api/settings", set, &got)
		if got.Club != s.Store.Settings().Club {
			t.Errorf("reply club %+v, saved %+v", got.Club, s.Store.Settings().Club)
		}
		return got.Club
	}
	if c := s.Store.Settings().Club; c.Name != "CASA" || c.Short != "CAS" {
		t.Fatalf("default club %q %q", c.Name, c.Short)
	}
	if c := lang("en"); c.Name != "HOME" || c.Short != "HOM" {
		t.Errorf("in English: %q %q", c.Name, c.Short)
	}
	if c := lang("pt"); c.Name != "CASA" || c.Short != "CAS" {
		t.Errorf("back in Portuguese: %q %q", c.Name, c.Short)
	}
	set := s.Store.Settings()
	set.Club.Name, set.Club.Short = "ATLÉTICO", "ATL"
	call(t, s, "PUT", "/api/settings", set, nil)
	if c := lang("en"); c.Name != "ATLÉTICO" || c.Short != "ATL" {
		t.Errorf("a typed name changed: %q %q", c.Name, c.Short)
	}
}

// The server keeps the next-game note in words, so a new language writes it again.
func TestLangRewritesNextNote(t *testing.T) {
	s := newServer(t)
	t.Cleanup(func() { i18n.SetLang(i18n.Default) })
	s.RefreshNext()
	if note := s.State.Snapshot().Game.NextNote; !strings.Contains(note, "escalão") {
		t.Fatalf("note in pt: %q", note)
	}
	set := s.Store.Settings()
	set.Lang = "en"
	call(t, s, "PUT", "/api/settings", set, nil)
	eventually(t, func() bool { return strings.Contains(s.State.Snapshot().Game.NextNote, "age group") }, "the note in English")
}
