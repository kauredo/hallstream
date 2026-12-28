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
	want("no code before the restart", `document.querySelector("#cxPhone")?.textContent.includes("Depois, aparece o código QR.") && document.querySelectorAll("#cxPhone ol li").length === 3 && !document.querySelector("#cxPhone img")`)

	open("case=12&input=manual&lan=restart#definicoes")
	want("Definições promises an address", `document.querySelector("#dPhoneNet")?.textContent.includes("Depois, aparece o endereço.") && document.querySelectorAll("#dPhoneNet ol li").length === 3`)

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
		{"off", `document.querySelector("#wzHead .wz-why.bad")?.textContent.includes("O clube ficou guardado. Não consegui falar com a FPB. Confirme a internet. Depois carregue")`},
		{"none", `document.querySelector("#wzHead .wz-why.bad")?.textContent.includes("não tem equipas com esse nome")`},
	} {
		open("case=5&fpb=" + c.fpb + "#inicio")
		want("the club step", `(document.querySelector('[data-wz="1"]')?.click(), !!document.querySelector("#wClubSearch"))`)
		want("no banner on the wizard", `!(`+shown("#setupAsk")+`)`)
		want("save", `(document.querySelector("#wClubSearch").value = "Clube Exemplo", document.querySelector('[data-wz-act="club"]').click(), true)`)
		want("fpb="+c.fpb, c.want)
		want("Seguinte stays free", `!document.querySelector('#wzNav [data-wz="2"]').disabled`)
	}
}
