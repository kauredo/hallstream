package web

import (
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/chromedp/chromedp"

	assets "github.com/kauredo/hallstream/web"
)

// A new install finds the setup on the first tab, names a team there, gets its
// phone set up and fetches the club from the FPB, with no dead end on the way.
func TestPanelFirstRun(t *testing.T) {
	parallelChromeTest(t)
	srv := httptest.NewServer(newServerFiles(t, assets.FS))
	t.Cleanup(srv.Close)
	tab := chrome(t) // after the server, so the panel's event stream ends before the server closes
	open := func(query string) {
		t.Helper()
		if err := chromedp.Do(tab, chromedp.Navigate(srv.URL+"/painel?mock=1&grupos=0&"+query)); err != nil {
			t.Fatal(err)
		}
	}
	shown := func(sel string) string { return `document.querySelector("` + sel + `")?.getClientRects().length > 0` }
	want := func(step, js string) {
		t.Helper()
		if err := until(tab, js); err != nil {
			t.Errorf("%s: %v", step, err)
		}
	}

	open("case=1&update=ask#jogo")
	want("the setup alone", shown("#setupAsk")+` && !(`+shown("#checkAsk")+`) && !!document.querySelector("#jNewGroup")`)
	filled := func(sel string) string {
		return `getComputedStyle(document.querySelector(` + strconv.Quote(sel) + `)).backgroundColor !== "rgba(0, 0, 0, 0)"`
	}
	want("the banner links both downloads", `document.querySelectorAll('#setupAsk a[target="_blank"][href="https://obsproject.com"], #setupAsk a[target="_blank"][href="https://droidcam.app/obs/"]').length === 2`)
	want("one filled button, the setup's", filled("#setupAsk .btn.primary")+` && !(`+filled("#jNewGroup .btn.primary")+`)`)
	click(t, tab, `#jNewGroup [type="submit"]`)
	want("an empty name is refused", `document.querySelector("#jNewGroup .msg.err")?.textContent.length > 0`)
	want("the team", `(document.querySelector("#jNewGroupName").value = "Seniores", document.querySelector('#jNewGroup [type="submit"]').click(), true)`)
	// Later draws of the tab must not take the focus or push the field away.
	time.Sleep(time.Second)
	want("the game opens on the opponent", `document.activeElement?.id === "jName" && document.activeElement.getBoundingClientRect().bottom < innerHeight && document.querySelector("#jGroup").selectedOptions[0].textContent.includes("Seniores")`)
	click(t, tab, `#setupAsk [data-act="setup-later"]`)
	want("put off, the next question", `!(`+shown("#setupAsk")+`) && `+shown("#checkAsk"))

	open("case=2&input=manual#caixa")
	want("phone access off", `!!document.querySelector('#cxPhone [data-act="phone-on"]')`)
	click(t, tab, `#cxPhone [data-act="phone-on"]`)
	want("on, with a PIN and an address", `/\b\d{4}\b/.test(document.querySelector("#cxPhone b")?.textContent) && !!document.querySelector("#cxPhone .cx-qr")`)

	open("case=3&input=manual&lan=restart#caixa")
	want("no code before the restart", `document.querySelector("#cxPhone")?.textContent.includes("Depois, o código QR está no separador Marcação.") && document.querySelectorAll("#cxPhone ol li").length === 3 && !document.querySelector("#cxPhone img")`)
	want("the linked box is not passed off as the source", `!!document.querySelector("#cxStatus .dot.on") && document.querySelector("#cxStatus").textContent.includes("o resultado vem do telemóvel")`)

	open("case=13#caixa")
	want("a box in use says nothing of the sort", `!!document.querySelector("#cxStatus .dot.on") && !document.querySelector("#cxStatus").textContent.includes("Agora não é usada")`)
	open("case=14&input=manual&demo=1#caixa")
	want("nor does the demo, whose score is invented", `!!document.querySelector("#cxStatus .dot.wait") && !document.querySelector("#cxStatus").textContent.includes("Agora não é usada")`)

	open("case=12&input=manual&lan=restart#definicoes")
	want("Definições promises an address", `document.querySelector("#dPhoneNet")?.textContent.includes("Depois, o endereço está no separador Definições.") && document.querySelectorAll("#dPhoneNet ol li").length === 3`)

	open("case=6&act=wz&n=2&input=manual#inicio")
	lead := `document.querySelector("#wzNav .btn.primary")?`
	want("one button, the footer's, saves", lead+`.textContent === "Guardar" && !document.querySelector('#wzBody [data-wz-act]') && `+filled("#wzNav .btn.primary"))
	click(t, tab, `#wzNav .btn.primary`)
	want("the scoring step", `!!document.querySelector('#wzPhoneNet')`)
	want("saved, turning access on leads", filled(`#wzPhoneNet [data-act="phone-on"]`)+` && !(`+filled("#wzNav .btn.primary")+`) && `+lead+`.textContent === "Seguinte"`)
	want("scoring by phone is not done while no phone gets in", `!!document.querySelector('#wzPhoneNet [data-act="phone-on"]') && !document.querySelector("#wzHead .wz-state.st-ok")`)

	open("case=7#inicio")
	want("the club step", `(document.querySelector('[data-wz="1"]')?.click(), !!document.querySelector("#wClubSearch"))`)
	want("Seguinte saves a typed name", `(document.querySelector("#wClubSearch").value = "Clube Exemplo", document.querySelector('#wzNav [data-wz="2"]').click(), true)`)
	want("and fetches", `document.querySelector("#wzBody .wz-list")?.textContent.includes("2 escalões")`)

	open("case=9&fpb=once#jogo")
	want("the empty tab", `!!document.querySelector("#jNewGroupName")`)
	want("a team by hand", `(document.querySelector("#jNewGroupName").value = "Seniores", document.querySelector('#jNewGroup [type="submit"]').click(), true)`)
	want("made", `!!document.querySelector("#jName")`)
	click(t, tab, `#setupAsk [data-act="setup-go"]`)
	want("the club step", `(document.querySelector('[data-wz="1"]')?.click(), !!document.querySelector("#wClubSearch"))`)
	save := `(document.querySelector("#wClubSearch").value = "Clube Exemplo", document.querySelector('[data-wz-act="club"]').click(), true)`
	want("typed", `(document.querySelector("#wClubSearch").value = "Clube Exemplo", document.querySelector('#wzNav .btn.primary').click(), true)`)
	want("not done, and offered again", `!!document.querySelector("#wzHead .wz-why.bad") && `+shown(`[data-wz-act='club']`))
	want("save again", save)
	want("the same name fetches again", `document.querySelector("#wzBody .wz-list").textContent.includes("3 escalões") && !!document.querySelector("#wzHead .wz-state.st-ok")`)

	open("case=10&fpb=slow#inicio")
	want("the club step", `(document.querySelector('[data-wz="1"]')?.click(), !!document.querySelector("#wClubSearch"))`)
	want("save", save)
	want("one import at a time", `!!document.querySelector("#wzHead .wz-state.st-wait") && document.querySelector('[data-wz-act="club"]').disabled && document.querySelector("#wClubSearch").disabled`)
	want("typing meanwhile", `(document.querySelector("#wHome").value = "Novo nome", true)`)
	want("the end keeps it", `document.querySelector("#wzBody .wz-list").textContent.includes("2 escalões") && !document.querySelector('[data-wz-act="club"]').disabled && document.querySelector("#wHome").value === "Novo nome"`)
	// Undone, or the next navigation stops on the reload warning.
	want("undone", `(document.querySelector("#wHome").value = document.querySelector("#wHome").defaultValue, true)`)

	// A poll that saw the import running must not wipe what it said when it ended.
	open("case=14&fpb=partial#inicio")
	want("the club step", `(document.querySelector('[data-wz="1"]')?.click(), !!document.querySelector("#wClubSearch"))`)
	want("save", save)
	want("the team that failed", `!!document.querySelector("#wzHead .wz-why.bad")`)
	time.Sleep(3 * time.Second)
	want("still said", `document.querySelector("#wzHead .wz-why.bad")?.textContent.includes("Sub 16")`)

	open("case=11&act=wz&n=2&input=manual&lan=nonet#inicio")
	want("its button", `document.querySelector("#wzNav .btn.primary")?.textContent === "Guardar"`)
	click(t, tab, `#wzNav .btn.primary`)
	want("the scoring step", `!!document.querySelector("#wzPhoneNet")`)
	want("no network is not done", `document.querySelector("#wzPhoneNet").textContent.includes("nenhuma rede") && !document.querySelector("#wzHead .wz-state.st-ok")`)

	open("case=13&update=1#jogo")
	want("no banner to take the lead from Criar", `!!document.querySelector("#jNewGroup") && !(`+shown("#setupAsk")+`) && `+filled("#jNewGroup .btn.primary"))

	open("case=8&obs=live#jogo")
	want("no setup banner on air", `!document.querySelector("#liveAir").hidden && !(`+shown("#setupAsk")+`)`)

	open("case=4&pc=0&input=manual#caixa")
	want("a phone turns nothing on", `!!document.querySelector("#cxPhone") && !document.querySelector('[data-act="phone-on"]') && !(`+shown("#setupAsk")+`)`)

	for _, c := range []struct{ fpb, want string }{
		{"", `document.querySelector("#wzBody .wz-list").textContent.includes("2 escalões")`},
		{"off", `document.querySelector("#wzSaveMsg")?.textContent.includes("O clube ficou guardado. Não consegui falar com a FPB. Confirme a internet. Depois carregue")`},
		{"none", `document.querySelector("#wzSaveMsg")?.textContent.includes("não tem equipas com esse nome")`},
	} {
		open("case=5&fpb=" + c.fpb + "#inicio")
		want("the club step", `(document.querySelector('[data-wz="1"]')?.click(), !!document.querySelector("#wClubSearch"))`)
		want("no banner on the wizard", `!(`+shown("#setupAsk")+`)`)
		want("save", `(document.querySelector("#wClubSearch").value = "Clube Exemplo", document.querySelector('[data-wz-act="club"]').click(), true)`)
		want("fpb="+c.fpb, c.want)
		want("Seguinte stays free", `!document.querySelector('#wzNav [data-wz="2"]').disabled`)
	}
}

// After "Criar" the opponent comes first with one save in sight, an import error
// is written once, and a changed step asks before a reload drops it.
func TestPanelFirstRunSecondPass(t *testing.T) {
	parallelChromeTest(t)
	srv := httptest.NewServer(newServerFiles(t, assets.FS))
	t.Cleanup(srv.Close)
	tab := chrome(t)
	want := func(step, js string) {
		t.Helper()
		if err := until(tab, js); err != nil {
			t.Errorf("%s: %v", step, err)
		}
	}
	create := func(width, height int64, query string) {
		t.Helper()
		if err := chromedp.Do(tab, chromedp.EmulateViewport(width, height), chromedp.Navigate(srv.URL+"/painel?mock=1&grupos=0&"+query)); err != nil {
			t.Fatal(err)
		}
		want("a team by hand", `!!document.querySelector("#jNewGroupName") && (document.querySelector("#jNewGroupName").value = "Seniores", document.querySelector('#jNewGroup [type="submit"]').click(), true)`)
		want("made", `!!document.querySelector("#jName") && !!document.querySelector("#jFixtures details.fx-add")`)
	}

	create(1440, 900, "case=1#jogo")
	want("the opponent before the calendar", `!!(document.querySelector("#jName").compareDocumentPosition(document.querySelector("#jFixtures")) & Node.DOCUMENT_POSITION_FOLLOWING)`)
	want("no second save open", `!document.querySelector("#jFixtures details.fx-add").open`)
	want("the closed form shows it opens", `getComputedStyle(document.querySelector("#jFixtures .fx-add > summary")).display === "list-item"`)
	want("save the game", `(document.querySelector("#jName").value = "Ribeira", document.querySelector("#jName").dispatchEvent(new Event("input", { bubbles: true })), document.querySelector('#jogo [data-act="save-game"]').click(), true)`)
	want("the calendar goes back above", `!!(document.querySelector("#jName").compareDocumentPosition(document.querySelector("#jFixtures")) & Node.DOCUMENT_POSITION_PRECEDING)`)

	create(390, 844, "case=2#jogo")
	time.Sleep(time.Second) // the squad draws after the focus
	want("the colours clear of the save bar", `document.querySelector(".colorbtn").getBoundingClientRect().bottom <= document.querySelector("#jogo .savebar").getBoundingClientRect().top`)
	want("a long name wraps inside the card", `(document.querySelector("#jMade").textContent = "x".repeat(60), document.querySelector("#jMade").scrollWidth <= document.querySelector("#jMade").clientWidth && document.documentElement.scrollWidth <= innerWidth)`)
	click(t, tab, `#setupAsk [data-act="setup-go"]`)
	want("steps are rules, not boxes", `getComputedStyle(document.querySelector('[data-wz="3"]')).borderTopWidth === "0px" && getComputedStyle(document.querySelector('[data-wz="3"]')).borderBottomWidth === "3px"`)

	if err := chromedp.Do(tab, chromedp.Navigate(srv.URL+"/painel?mock=1&case=4#definicoes")); err != nil {
		t.Fatal(err)
	}
	want("the whole of a tall crest", `document.querySelector("#dCrestImg")?.naturalHeight > 0 && document.querySelector("#dCrestImg").getBoundingClientRect().bottom <= document.querySelector(".club-crest").getBoundingClientRect().bottom`)

	if err := chromedp.Do(tab, chromedp.Navigate(srv.URL+"/painel?mock=1&grupos=0&case=3&fpb=off#inicio")); err != nil {
		t.Fatal(err)
	}
	asks := `!window.dispatchEvent(new Event("beforeunload", { cancelable: true }))`
	want("the club step", `(document.querySelector('[data-wz="1"]')?.click(), !!document.querySelector("#wClubSearch"))`)
	want("a clean step reloads freely", `!(`+asks+`)`)
	want("a changed one asks", `(document.querySelector("#wClubSearch").value = "Clube Exemplo", `+asks+`)`)
	once := `document.querySelector("#tab-inicio").innerText.split("Não consegui falar com a FPB").length === 2`
	want("save", `(document.querySelector('#wzNav .btn.primary').click(), true)`)
	want("the error beside the button", `document.querySelector("#wzSaveMsg")?.textContent.includes("FPB")`)
	want("said once", once+` && !!document.querySelector("#wzHead .wz-state.st-bad")`)
	// An edit hides "Guardar o clube" and its message, so the step's title says it again.
	want("an edit keeps the error on screen", `(document.querySelector("#wHome").value = "Vale Novo", document.querySelector("#wHome").dispatchEvent(new Event("input", { bubbles: true })), document.querySelector("#wzHead .wz-why.bad")?.textContent.includes("FPB"))`)
	want("undone", `(document.querySelector("#wHome").value = document.querySelector("#wHome").defaultValue, document.querySelector("#wHome").dispatchEvent(new Event("input", { bubbles: true })), true)`)
	want("away", `(document.querySelector('[data-wz="0"]').click(), !!document.querySelector("#wLang"))`)
	want("and back", `(document.querySelector('[data-wz="1"]').click(), !!document.querySelector("#wClubSearch"))`)
	want("still said once", once)

	// Saving a language reloads the page itself, so it must not ask.
	if err := chromedp.Do(tab, chromedp.Navigate(srv.URL+"/painel?mock=1&case=5#inicio")); err != nil {
		t.Fatal(err)
	}
	want("a new language", `!!document.querySelector("#wLang") && (window.addEventListener("beforeunload", (e) => sessionStorage.setItem("asked", e.defaultPrevented)), document.querySelector("#wLang").value = "en", document.querySelector("#wLang").value === "en" && (document.querySelector("#wzNav .btn.primary").click(), true))`)
	time.Sleep(time.Second) // a poll that straddles the reload errors out
	want("reloads without asking", `sessionStorage.getItem("asked") === "false"`)
}

// The scoring step's radio always has the source in use, so the step never says one is still to be chosen,
// and like the language it is not done until it is confirmed.
func TestPanelWizardScoringSourceIsChosen(t *testing.T) {
	parallelChromeTest(t)
	srv := httptest.NewServer(newServerFiles(t, assets.FS))
	t.Cleanup(srv.Close)
	tab := chrome(t) // after the server, so the panel's event stream ends before the server closes
	if err := chromedp.Do(tab, chromedp.Navigate(srv.URL+"/painel#inicio")); err != nil {
		t.Fatal(err)
	}
	if err := until(tab, `(document.querySelector('#wzSteps [data-wz="2"]')?.click(), !!document.querySelector('input[name="wInput"][value="console"]:checked'))`); err != nil {
		t.Fatal("the box is selected: ", err)
	}
	if err := until(tab, `document.querySelector("#wzHead .wz-why").textContent === "A caixa do marcador ainda não ligou a este computador."`); err != nil {
		t.Fatal("says what is missing from the selected source: ", err)
	}
	if err := until(tab, `!!document.querySelector('#wzBody [data-goto="caixa"]')`); err != nil {
		t.Fatal("and the way to fix it: ", err)
	}
	// The mock's box is connected and the step was never saved.
	if err := chromedp.Do(tab, chromedp.Navigate(srv.URL+"/painel?mock=1#inicio")); err != nil {
		t.Fatal(err)
	}
	if err := until(tab, `(document.querySelector('#wzSteps [data-wz="2"]')?.click(), document.querySelector("#wzHead .wz-why")?.textContent === "Confirme de onde vem o resultado." && !!document.querySelector("#wzHead .st-todo"))`); err != nil {
		t.Fatal("ready but not confirmed: ", err)
	}
	if err := until(tab, `!document.querySelector("#wzBody").textContent.includes("O passo fica feito quando a caixa ligar.")`); err != nil {
		t.Fatal("no promise that an unsaved step finishes itself: ", err)
	}
	if err := until(tab, `(document.querySelector("#wzNav .btn.primary").click(), !!document.querySelector('#wzSteps [data-wz="2"].st-ok'))`); err != nil {
		t.Fatal("done once confirmed: ", err)
	}
	if err := until(tab, `(document.querySelector('#wzSteps [data-wz="2"]').click(), document.querySelector("#wzBody").textContent.includes("O passo fica feito quando a caixa ligar."))`); err != nil {
		t.Fatal("a saved step keeps the note: ", err)
	}
}
