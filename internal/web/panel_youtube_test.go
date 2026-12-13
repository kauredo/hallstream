package web

import (
	"net/http/httptest"
	"net/url"
	"testing"

	"github.com/chromedp/chromedp"

	assets "github.com/kauredo/hallstream/web"
)

// With the built-in client, Definições > YouTube is one button; the club's own
// client fields open behind "Usar um cliente Google próprio" and close again.
// Without it, the fields show straight away, as before.
func TestPanelYouTubeBuiltInClient(t *testing.T) {
	parallelChromeTest(t)
	srv := httptest.NewServer(newServerFiles(t, assets.FS))
	t.Cleanup(srv.Close)
	tab := chrome(t)
	if err := chromedp.Do(tab, chromedp.Navigate(srv.URL+"/painel?mock=1&setup=done&yt=builtin#definicoes")); err != nil {
		t.Fatal(err)
	}
	box := `document.querySelector("#definicoes #ytSetup")`
	if err := until(tab, `(b => !!b && !!b.querySelector('[data-act="yt-connect"]:not([disabled])') && !b.querySelector("#ytId") && !!b.querySelector('[data-act="yt-own"]'))(`+box+`)`); err != nil {
		t.Fatalf("one button with the built-in client: %v", err)
	}
	click(t, tab, `#definicoes #ytSetup [data-act="yt-own"]`)
	if err := until(tab, `(b => !!b.querySelector("#ytId") && !!b.querySelector('[data-act="yt-connect"][disabled]') && !!b.querySelector('[data-act="yt-builtin"]'))(`+box+`)`); err != nil {
		t.Fatalf("the own client's fields: %v", err)
	}
	click(t, tab, `#definicoes #ytSetup [data-act="yt-builtin"]`)
	if err := until(tab, `(b => !b.querySelector("#ytId") && !!b.querySelector('[data-act="yt-connect"]:not([disabled])'))(`+box+`)`); err != nil {
		t.Fatalf("back to one button: %v", err)
	}

	if err := chromedp.Do(tab, chromedp.Navigate(srv.URL+"/painel?mock=1&setup=done&yt=off#definicoes")); err != nil {
		t.Fatal(err)
	}
	if err := until(tab, `(b => !!b && !!b.querySelector("#ytId") && !b.querySelector('[data-act="yt-own"]') && !b.querySelector('[data-act="yt-builtin"]'))(`+box+`)`); err != nil {
		t.Errorf("fields without the built-in client: %v", err)
	}
}

// In the app's own window window.open returns null: the panel asks the
// program to open Google's page and links to it while the login waits. With a
// tab, it does neither.
func TestPanelYouTubeConnectWithoutATab(t *testing.T) {
	parallelChromeTest(t)
	srv := httptest.NewServer(newServerFiles(t, assets.FS))
	t.Cleanup(srv.Close)
	tab := chrome(t)
	box := `document.querySelector("#definicoes #ytSetup")`
	for _, c := range []struct {
		name, open string
		tab        bool
	}{{"no tab", `() => null`, false}, {"a tab", `() => ({ location: {}, close() {} })`, true}} {
		if err := chromedp.Do(tab, chromedp.Navigate(srv.URL+"/painel?mock=1&setup=done&yt=builtin&case="+url.QueryEscape(c.name)+"#definicoes")); err != nil {
			t.Fatal(err)
		}
		if err := until(tab, `!!`+box+`?.querySelector('[data-act="yt-connect"]:not([disabled])')`); err != nil {
			t.Fatalf("%s: %v", c.name, err)
		}
		if _, err := chromedp.Run(tab, chromedp.Evaluate[bool](`(window.open = `+c.open+`, true)`)); err != nil {
			t.Fatal(err)
		}
		click(t, tab, `#definicoes #ytSetup [data-act="yt-connect"]`)
		link := `!!` + box + `.querySelector('.hint a[href^="https://accounts.google.com/"][target="_blank"]')`
		if c.tab {
			if err := until(tab, `window.mockYtConnect && window.mockYtConnect.open === false && !(`+link+`)`); err != nil {
				t.Errorf("%s: %v", c.name, err)
			}
			continue
		}
		if err := until(tab, `window.mockYtConnect && window.mockYtConnect.open === true && `+link); err != nil {
			t.Fatalf("%s: the link while the login waits: %v", c.name, err)
		}
		if err := until(tab, `!!`+box+`.querySelector('[data-act="yt-disconnect"]') && !(`+link+`)`); err != nil {
			t.Errorf("%s: the link after the login: %v", c.name, err)
		}
	}
}
