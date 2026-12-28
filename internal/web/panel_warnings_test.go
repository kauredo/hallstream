package web

import (
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/chromedp/chromedp"

	assets "github.com/kauredo/hallstream/web"
)

// What is broken shows above every tab, on air included, and keeps the stream
// bar from calling the game ready.
func TestPanelWarnings(t *testing.T) {
	parallelChromeTest(t)
	srv := httptest.NewServer(newServerFiles(t, assets.FS))
	t.Cleanup(srv.Close)
	tab := chrome(t) // after the server, so the panel's event stream ends before the server closes
	const warned = `(document.querySelector("#warnings:not([hidden])") || {}).textContent || ""`
	for i, c := range []struct{ query, want string }{
		{"obs=ready&demo=1#ecras", `(` + warned + `).includes("demonstração") && !document.querySelector("#streamBar .dot.ready") && !document.querySelector('#streamBar [data-act="stream-start"].primary')`},
		{"obs=ready&box=mudo#ecras", `(` + warned + `).includes("não envia nada") && !document.querySelector("#streamBar .dot.ready")`},
		{"obs=live&box=mudo#ecras", `(` + warned + `).includes("não envia nada")`},
		{"obs=live&box=mudo#jogo", `(` + warned + `).includes("não envia nada")`},
		{"obs=live&box=procura#jogo", `(` + warned + `).includes("A caixa não está ligada")`},
		{"obs=ready&box=procura#ecras", `!(` + warned + `) && !!document.querySelector("#streamBar .ready li")`},
		{"obs=ready&box=mudo&demo=1#ecras", `(` + warned + `).includes("demonstração") && !(` + warned + `).includes("não envia nada")`},
		{"obs=ready&box=mudo&cabo=lendo#ecras", `!(` + warned + `) && !!document.querySelector("#streamBar .dot.ready")`},
		{"obs=ready&cams=3&health=mixed#jogo", `document.querySelectorAll("#warnings li").length === 2`},
		{"obs=dropped#jogo", `(` + warned + `).includes("A transmissão parou") && !document.querySelector("#liveAir").hidden`},
		{"obs=dropped#ecras", `!(` + warned + `) && document.querySelector("#streamBar h2")?.textContent === "A transmissão parou"`},
		{"obs=lost#jogo", `(` + warned + `).includes("Sem ligação ao OBS") && !(` + warned + `).includes("A transmissão parou") && document.querySelector("#liveAir").textContent === "Sem OBS"`},
		{"obs=lost#ecras", `document.querySelector("#streamBar h2")?.textContent === "Sem ligação ao OBS" && !!document.querySelector('#streamBar [data-act="obs-repair"]')`},
		{"obs=lost&pc=0#jogo", `(` + warned + `).includes("computador do jogo") && !document.querySelector("#warnings a")`},
		{"obs=lost&pc=0#ecras", `!!document.querySelector("#streamBar h2") && !document.querySelector('#streamBar [data-act="obs-repair"]')`},
		{"obs=reconnect#jogo", `(` + warned + `).includes("perdeu a ligação") && document.querySelector("#liveAir.stopped")?.textContent === "A religar…"`},
		{"obs=reconnect#ecras", `document.querySelector("#streamBar")?.textContent.includes("Confirme a internet") && getComputedStyle(document.querySelector("#shortcutAsk")).display === "none"`},
		{"obs=live&box=mudo#jogo", `document.querySelector("#live").classList.contains("stale") && document.querySelector("#liveScore").dataset.stale === "Último lido"`},
		{"obs=ready&cams=4&health=noimage#jogo", `document.querySelectorAll("#warnings li").length === 1 && (` + warned + `).includes("Sem imagem: ")`},
		{"obs=off#ecras", `!!document.querySelector('#streamBar [data-act="obs-repair"]')`},
		{"obs=ready#ecras", `!(` + warned + `) && !!document.querySelector("#streamBar .dot.ready")`},
	} {
		// case=: a URL that differs only in its hash would not load again.
		if err := chromedp.Do(tab, chromedp.Navigate(srv.URL+"/painel?mock=1&case="+strconv.Itoa(i)+"&"+c.query)); err != nil {
			t.Fatal(err)
		}
		if err := until(tab, c.want); err != nil {
			t.Errorf("%s: %v", c.query, err)
		}
	}

	// Scrolled past the list, a bar keeps the newest warning at the top.
	if err := chromedp.Do(tab, chromedp.Navigate(srv.URL+"/painel?mock=1&case=bar&obs=live&box=mudo#jogo")); err != nil {
		t.Fatal(err)
	}
	if err := until(tab, `document.querySelector("#warnBar").hidden && !!document.querySelector("#warnings li")`); err != nil {
		t.Fatal(err)
	}
	if err := until(tab, `(scrollTo(0, document.body.scrollHeight), !document.querySelector("#warnBar").hidden && document.querySelector("#warnBar").textContent.includes("não envia nada"))`); err != nil {
		t.Errorf("no bar once scrolled: %v", err)
	}
	if err := until(tab, `(document.querySelector("#warnBar").click(), scrollY === 0 && document.querySelector("#warnBar").hidden)`); err != nil {
		t.Errorf("the bar does not lead back to the list: %v", err)
	}

	// One that clears and comes back never leaves; one that stays clear goes.
	if err := chromedp.Do(tab, chromedp.Navigate(srv.URL+"/painel?mock=1&case=hold&obs=ready&demo=1#jogo")); err != nil {
		t.Fatal(err)
	}
	const shown = `!!document.querySelector("#warnings:not([hidden]) li")`
	demo := func(on string) string {
		return `fetch("/api/demo", { method: "POST", body: JSON.stringify({ on: ` + on + ` }) }).then(() => new Promise(r => setTimeout(r, 500))).then(() => ` + shown + `)`
	}
	if err := until(tab, shown); err != nil {
		t.Fatal(err)
	}
	for _, on := range []string{"false", "true", "false"} {
		ok, err := chromedp.Run(tab, chromedp.Evaluate[bool](demo(on), chromedp.EvalAwaitPromise))
		if err != nil || !ok {
			t.Fatalf("demo %s: shown %v, %v", on, ok, err)
		}
	}
	if err := until(tab, `!`+shown); err != nil {
		t.Errorf("a cleared warning never left: %v", err)
	}
}
