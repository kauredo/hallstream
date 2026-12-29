package web

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/chromedp/chromedp"

	"github.com/kauredo/hallstream/internal/i18n"
	assets "github.com/kauredo/hallstream/web"
)

// Seguinte keeps what was just chosen on a wizard step, and says so on the button.
func TestPanelWizardNextSaves(t *testing.T) {
	// Not parallel: the language it saves is the whole program's.
	t.Cleanup(func() { i18n.SetLang("pt") })
	s := newServerFiles(t, assets.FS)
	srv := httptest.NewServer(s)
	t.Cleanup(srv.Close)
	tab := chrome(t) // after the server, so the panel's event stream ends before the server closes
	if err := chromedp.Do(tab, chromedp.Navigate(srv.URL+"/painel#inicio")); err != nil {
		t.Fatal(err)
	}
	want := func(step, js string) {
		t.Helper()
		if err := until(tab, js); err != nil {
			t.Fatalf("%s: %v", step, err)
		}
	}
	next := `document.querySelector("#wzNav .btn.primary")`
	pick := func(sel, value string) string {
		return `(function () { var el = document.querySelector("` + sel + `"); if (!el) return false; el.value = "` + value + `"; el.dispatchEvent(new Event("input", { bubbles: true })); return el.value === "` + value + `"; })()`
	}
	step := func(n string) string { return `document.querySelector('#wzSteps [data-wz="` + n + `"]')?.click(), ` }

	want("the language step", `(`+step("0")+`!!document.querySelector("#wLang"))`)
	want("never saved, the footer saves", next+`?.textContent === "Guardar e seguir"`)
	want("another language", pick("#wLang", "en"))
	want("says it saves", next+`.textContent === "Guardar e seguir"`)
	want("press", `(`+next+`.click(), true)`)
	// The reload ends a poll that is under way, so ask again.
	reread := `document.documentElement.lang.startsWith("en") && !!` + next
	for try := 0; until(tab, reread) != nil && try < 3; try++ {
		time.Sleep(200 * time.Millisecond)
	}
	want("saved and read again", reread)
	if got := s.Store.Settings().Lang; got != "en" {
		t.Fatalf("language %q", got)
	}

	want("saved, Seguinte again", `(`+step("0")+next+`?.textContent === "Next")`)
	want("the club step", `(`+step("1")+`!!document.querySelector("#wHome"))`)
	want("a new name", pick("#wHome", "Exemplo"))
	want("says it saves", next+`.textContent === "Save and continue"`)
	want("an FPB name too", pick("#wClubSearch", "Clube Exemplo"))
	want("an import keeps the step", next+`.textContent === "Save"`)
	want("cleared", pick("#wClubSearch", ""))
	want("press", `(`+next+`.click(), true)`)
	want("on to the scoring", `!!document.querySelector('input[name="wInput"]')`)
	if got := s.Store.Settings().Club.Name; got != "Exemplo" {
		t.Fatalf("club %q", got)
	}

	want("the phone", `(function () { var el = document.querySelector('input[value="manual"]'); el.click(); el.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`)
	want("stays for the phone access", next+`.textContent === "Save"`)
	want("press", `(`+next+`.click(), true)`)
	want("saved, access to turn on", `!!document.querySelector('#wzPhoneNet [data-act="phone-on"]')`)
	if got := s.Store.Settings().Input; got != "manual" {
		t.Fatalf("input %q", got)
	}

	if err := chromedp.Do(tab, chromedp.Navigate(srv.URL+"/painel#jogo")); err != nil {
		t.Fatal(err)
	}
	want("a team", `(function () { var f = document.querySelector("#jNewGroup"); if (!f) return false; document.querySelector("#jNewGroupName").value = "Seniores"; f.querySelector('[type="submit"]').click(); return true; })()`)
	want("said, beside the opponent", `document.activeElement?.id === "jName" && document.querySelector("#jMade")?.textContent.includes("Seniores") && !document.querySelector('[data-act="new-game"]')`)
}

// The language list is whole before the status arrives, or if it never does.
func TestPanelWizardLanguagesNeedNoStatus(t *testing.T) {
	parallelChromeTest(t)
	s := newServerFiles(t, assets.FS)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/status" {
			http.Error(w, "no status", http.StatusBadGateway)
			return
		}
		s.ServeHTTP(w, r)
	}))
	t.Cleanup(srv.Close)
	tab := chrome(t)
	if err := chromedp.Do(tab, chromedp.Navigate(srv.URL+"/painel#inicio")); err != nil {
		t.Fatal(err)
	}
	if err := until(tab, `!!document.querySelector('#wLang option[value="en"]') && document.querySelector("#wLang").value === "pt"`); err != nil {
		t.Fatal("the other languages: ", err)
	}
}

// Leaving a step by Anterior, a step mark or a tab saves it like Seguinte; a step that can't be saved keeps the volunteer there.
func TestPanelWizardLeaveSaves(t *testing.T) {
	// Not parallel: the language it saves is the whole program's.
	t.Cleanup(func() { i18n.SetLang("pt") })
	s := newServerFiles(t, assets.FS)
	srv := httptest.NewServer(s)
	t.Cleanup(srv.Close)
	tab := chrome(t) // after the server, so the panel's event stream ends before the server closes
	if err := chromedp.Do(tab, chromedp.Navigate(srv.URL+"/painel#inicio")); err != nil {
		t.Fatal(err)
	}
	want := func(step, js string) {
		t.Helper()
		if err := until(tab, js); err != nil {
			t.Fatalf("%s: %v", step, err)
		}
	}
	click := func(sel string) string {
		return `(function () { var el = document.querySelector('` + sel + `'); if (!el) return false; el.click(); return true; })()`
	}
	fill := func(sel, value string) string {
		return `(function () { var el = document.querySelector('` + sel + `'); if (!el) return false; el.value = "` + value + `"; el.dispatchEvent(new Event("input", { bubbles: true })); return el.value === "` + value + `"; })()`
	}
	mark := func(n string) string { return click(`#wzSteps [data-wz="` + n + `"]`) }
	const back = `#wzNav .btn:not(.primary)`
	name := func(want string) {
		t.Helper()
		if got := s.Store.Settings().Club.Name; got != want {
			t.Fatalf("club %q, want %q", got, want)
		}
	}

	want("the club step", mark("1"))
	want("a name", fill("#wHome", "Anterior"))
	want("back", click(back))
	want("on the language", `!!document.querySelector("#wLang")`)
	name("Anterior")
	if s.Store.Settings().FirstSetup.Steps["idioma"] != "" {
		t.Fatal("a step only looked at was ticked")
	}

	want("the club step again", mark("1"))
	want("a name", fill("#wHome", "Marca"))
	want("a step mark", mark("3"))
	want("on OBS", `!!document.querySelector('[data-wz-act="obs-setup"]')`)
	name("Marca")

	want("the club step again", mark("1"))
	want("a name", fill("#wHome", "Separador"))
	want("a tab", click(`.nav [data-tab="jogo"]`))
	want("on the game", `!document.querySelector("#tab-jogo").hidden`)
	name("Separador")

	// Empty: every way out stays, and says why beside the field.
	want("back to the wizard", click(`#setupAsk [data-act="setup-go"]`))
	want("the club step again", mark("1"))
	want("no name", fill("#wHome", ""))
	const told = `document.querySelector("#wHome")?.getAttribute("aria-invalid") === "true" && document.activeElement.id === "wHome" && document.querySelector("#wHome").closest("label").textContent.includes("Escreva o nome do clube.")`
	for _, out := range []string{back, `#wzSteps [data-wz="3"]`, `.nav [data-tab="jogo"]`, `#wzNav .btn.primary`} {
		want("away with "+out, `(document.activeElement.blur(), document.querySelectorAll(".wz-bad").forEach(function (x) { x.remove(); }), true)`)
		want("press "+out, click(out))
		want("told after "+out, told+` && !document.querySelector("#tab-inicio").hidden`)
	}
	name("Separador")

	want("a name again", fill("#wHome", "Exemplo"))
	want("the scoring step", mark("2"))
	want("the cable", `(function () { var el = document.querySelector('input[value="serial"]'); if (!el) return false; el.click(); el.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`)
	want("back", click(back))
	want("on the club", `!!document.querySelector("#wHome")`)
	if got := s.Store.Settings().Input; got != "serial" {
		t.Fatalf("input %q", got)
	}

	// A new language reloads the page: it still lands where the volunteer was going.
	want("the language", mark("0"))
	want("English", fill("#wLang", "en"))
	want("the OBS mark", mark("3"))
	landed := `document.documentElement.lang.startsWith("en") && !!document.querySelector('[data-wz-act="obs-setup"]')`
	for try := 0; until(tab, landed) != nil && try < 3; try++ {
		time.Sleep(200 * time.Millisecond)
	}
	want("on OBS in English", landed)
}
