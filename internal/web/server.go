// Package web is the HTTP server: overlay, panel, SSE and the panel API.
package web

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"mime"
	"net"
	"net/http"
	"net/url"
	"path"
	"runtime"
	"runtime/debug"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/kauredo/hallstream/internal/ble"
	"github.com/kauredo/hallstream/internal/fpb"
	"github.com/kauredo/hallstream/internal/gamelog"
	"github.com/kauredo/hallstream/internal/i18n"
	"github.com/kauredo/hallstream/internal/obsapp"
	"github.com/kauredo/hallstream/internal/obsws"
	"github.com/kauredo/hallstream/internal/source"
	"github.com/kauredo/hallstream/internal/state"
	"github.com/kauredo/hallstream/internal/store"
	"github.com/kauredo/hallstream/internal/update"
	"github.com/kauredo/hallstream/internal/youtube"
)

type Server struct {
	Store   *store.Store
	State   *state.Machine
	FPB     *fpb.Client
	OBS     *obsws.Client
	Camera  *obsws.Camera // set by New
	BLE     *ble.Reader   // nil in demo mode
	Files   fs.FS         // holds overlay/, painel/, fonts/, assets/
	Version string
	Port    int
	LAN     bool // listening on the hall's network, decided at start
	Log     func(string)
	// Shortcut makes the desktop shortcut and returns its path; nil where
	// the system has none (anything but Windows).
	Shortcut func() (string, error)
	// Autostart adds or removes the shortcut in the Startup folder; nil
	// where the system has none.
	Autostart func(on bool) error
	OBSApp    obsapp.App
	// UploadToken lets the program send each stream's logs; "" never sends.
	UploadToken string
	Timeline    *gamelog.Timeline // nil writes nothing
	// UseInput switches the score input to settings.input's new value; nil
	// in tests.
	UseInput func(name string)
	// Manual is the score kept by hand from /marcar; nil answers 503.
	Manual *source.Manual
	// Serial is the console on a serial cable; nil leaves GET /api/serial
	// with no status.
	Serial *source.Serial
	// SerialPorts lists the serial ports; nil lists none.
	SerialPorts func() ([]string, error)
	// RestartInput starts the running input again, so the cable reopens
	// with a new port or protocol; nil in tests.
	RestartInput func()
	// OpenFolder shows a folder in the system's file manager; nil answers 501.
	OpenFolder func(dir string) error
	// ShowPanel brings up the panel on this PC, for a second copy started
	// while this one runs; nil answers 501.
	ShowPanel func()
	// OpenBrowser opens a page in the default browser, for a panel inside
	// the app's own window, which can't open a tab; nil opens nothing.
	OpenBrowser func(url string)
	// UpdateURL is where RunUpdates asks for the newest release; "" is GitHub.
	UpdateURL string
	// Restart starts the program an update put at target and closes this
	// one; nil can't restart, so the panel only links to new versions.
	Restart func(target string) error
	// Install and CanInstall stand in for update.Install and
	// update.CanInstall in tests; nil uses those.
	Install    func(context.Context, *http.Client, update.Release, update.Hooks) error
	CanInstall func() error
	// FeedbackURL is the feedback worker's POST /feedback; "" leaves only the
	// GitHub link in Ajuda.
	FeedbackURL string
	// YouTubeBuiltIn is Hallstream's own OAuth client; empty when the build
	// carries none, which leaves only the club's own client.
	YouTubeBuiltIn youtube.Credentials

	mux        *http.ServeMux
	failMu     sync.Mutex
	setupMu    sync.Mutex     // one club setup or daily update at a time
	bg         sync.WaitGroup // background updates (tests wait on it)
	progMu     sync.Mutex
	prog       setupProgress
	camErr     error      // overlay.css lacks the time-out window
	switchMu   sync.Mutex // one camera switch at a time
	liveMu     sync.Mutex
	program    string         // the program scene last seen (under liveMu)
	expect     []pending      // the scenes the program switched to whose events have not come, oldest first (under liveMu)
	watch      watchFunc      // obsws.Watch; tests put a fake in
	onAir      string         // the scene the program last switched to itself; outlives a lost watch (under liveMu)
	returnTo   int            // the camera to put back when the screens with a camera end; 0 none (under liveMu)
	toScreen   string         // the screen the screen switch last saw (under switchMu)
	toRetry    bool           // its switch was skipped with the live camera unknown (under switchMu)
	toErr      error          // the screen switch's last result (under switchMu)
	inset      int            // the camera picked for the inset, 0 none (under switchMu)
	insetOn    *obsws.ItemRef // the item the inset last showed (under switchMu)
	insetKey   insetKey       // what the inset was last applied for (under switchMu)
	insetErr   error          // and its result (under switchMu)
	insetSwept bool           // every inset item was hidden since the start or the last failure (under switchMu)
	promoMu    sync.Mutex     // SyncPromo
	nextMu     sync.Mutex     // one RefreshNext at a time
	nextQueued atomic.Bool
	fixMu      sync.Mutex
	fix        fixtures
	syncMu     sync.Mutex  // SyncGame reads and publishes as one step
	setupOBSMu sync.Mutex  // one Configurar OBS or health check at a time
	setupOn    atomic.Bool // setupOBSMu is held: camera health rounds keep off OBS
	launchMu   sync.Mutex  // never start OBS twice
	roundMu    sync.Mutex  // one camera health round at a time
	obsMu      sync.Mutex
	health     obsHealth
	camVitals  map[string]obsws.Vitals // each camera's health, by scene and source (under obsMu)
	camStates  []camState              // the cameras' health (under obsMu)
	frames     []frameSample           // OBS's frame counts, one per health round, the last minute (under obsMu)
	stream     *obsws.Stream           // nil when OBS can't be asked
	// The stream stopped and the panel had not asked for it.
	// wasActive is the last status OBS answered with, kept while it can't be asked.
	wasActive, dropped, stopAsked bool

	ytMu        sync.Mutex
	yt          ytSaved
	ytRecs      []ytRecord
	ytLogin     *youtube.Login // a sign-in waiting for the browser
	ytLoginWith string         // the client ytLogin uses, ytBuiltIn or ytOwn
	ytErr       string
	ytEnded     string          // the broadcast of the post-stream card
	ytBusy      map[string]bool // broadcasts being finished
	ytAgain     map[string]bool // finish once more when the run ends
	ytRemote    []youtube.Broadcast
	ytRemoteAt  time.Time
	ytRemoteErr string
	ytSleep     func(time.Duration) // tests skip the waits

	uploads   *gamelog.Uploader
	logMu     sync.Mutex
	logStart  time.Time // when the stream on air started; zero off air
	lastGame  string    // the game last put in the timeline (under syncMu)
	lastSport string    // the sport SyncGame last saw; "" until the first sync (under syncMu)

	updateNow chan struct{}                  // wakes RunUpdates when the check is switched on
	newer     atomic.Pointer[update.Release] // a newer release, found by RunUpdates
	update    updateRun                      // the install the operator asked for

	staticCache sync.Map // embedded file path -> *staticAsset
	wordsCache  sync.Map // lang+"\x00"+zone -> *wordsAsset
}

type staticAsset struct {
	etag  string
	ctype string
	raw   []byte
	gz    []byte
}

type wordsAsset struct {
	etag string
	raw  []byte
	gz   []byte
}

func New(s *Server) *Server {
	if s.Log == nil {
		s.Log = func(string) {}
	}
	s.mux = http.NewServeMux()
	s.updateNow = make(chan struct{}, 1)
	s.newCamera()
	s.health.Problems = []string{}
	s.ytBusy, s.ytAgain = map[string]bool{}, map[string]bool{}
	if s.ytSleep == nil {
		s.ytSleep = time.Sleep
	}
	if s.watch == nil {
		s.watch = obsws.Watch
	}
	s.loadYouTube()
	s.newUploads()
	if s.OBS != nil {
		s.OBS.OnConnect = s.refreshOBS
	}
	s.routes()
	s.bleRoutes()
	s.captureRoutes()
	s.serialRoutes()
	s.cameraRoutes()
	s.appRoutes()
	s.promoRoutes()
	s.obsRoutes()
	s.youtubeRoutes()
	s.setupRoutes()
	return s
}

// once runs fn in the background, counted in bg. A panic in fn goes to the
// log and the program carries on; fn is not started again.
func (s *Server) once(name string, fn func()) {
	s.bg.Add(1)
	go func() {
		defer s.bg.Done()
		defer func() {
			if r := recover(); r != nil {
				s.Log(i18n.T("log.erro_inesperado", "tarefa", name, "erro", r) + "\n" + string(debug.Stack()))
			}
		}()
		fn()
	}()
}

// The ports the server tries, in order.
const FirstPort, LastPort = 8765, 8775

// Listen opens 127.0.0.1 (or every interface with phone access) on the
// first free port from 8765 to 8775.
func Listen(phone bool) (net.Listener, int, error) {
	host := "127.0.0.1"
	if phone {
		host = "0.0.0.0"
	}
	for p := FirstPort; p <= LastPort; p++ {
		if l, err := net.Listen("tcp", net.JoinHostPort(host, strconv.Itoa(p))); err == nil {
			return l, p, nil
		}
	}
	return nil, 0, i18n.Err("log.portas_ocupadas")
}

func (s *Server) routes() {
	m := s.mux
	files := http.FileServerFS(s.Files)
	// A new exe brings new scripts: browsers and OBS must ask again each time.
	static := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if name != "" && !strings.HasSuffix(r.URL.Path, "/") && s.serveCachedAsset(w, r, name, "") {
			return
		}
		files.ServeHTTP(w, r)
	})
	page := func(file string) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-cache")
			if s.serveCachedAsset(w, r, file, "") {
				return
			}
			http.ServeFileFS(w, r, s.Files, file)
		}
	}
	m.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/painel", http.StatusFound)
	})
	m.HandleFunc("GET /overlay", page("overlay/index.html"))
	m.HandleFunc("GET /painel", page("painel/index.html"))
	s.marcarRoutes(m, page)
	s.manualRoutes(m)
	for _, dir := range []string{"/overlay/", "/painel/", "/marcar/", "/i18n/", "/fonts/", "/assets/"} {
		m.Handle("GET "+dir, static)
	}
	m.HandleFunc("GET /i18n.js", s.words)
	media := http.StripPrefix("/media/", http.FileServer(http.Dir(s.Store.MediaDir())))
	m.HandleFunc("GET /media/", func(w http.ResponseWriter, r *http.Request) {
		// Logos come from outside (FPB, uploads): an SVG must never run scripts.
		w.Header().Set("Content-Security-Policy", "script-src 'none'")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		media.ServeHTTP(w, r)
	})

	m.HandleFunc("GET /api/state", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Write(s.State.JSON())
	})
	m.HandleFunc("GET /api/events", s.events)
	m.HandleFunc("GET /api/status", s.status)
	m.HandleFunc("POST /api/update", s.startUpdate)
	m.HandleFunc("POST /api/update/ask", s.answerUpdateAsk)
	m.HandleFunc("GET /api/settings", func(w http.ResponseWriter, r *http.Request) { reply(w, forCaller(s.Store.Settings(), r)) })
	m.HandleFunc("PUT /api/settings", s.putSettings)
	m.HandleFunc("PUT /api/stream", s.putStream)
	m.HandleFunc("POST /api/feedback", s.feedback)
	m.HandleFunc("POST /api/screen", s.screen)
	m.HandleFunc("POST /api/lower-third", s.lowerThird)
	m.HandleFunc("DELETE /api/lower-third", func(w http.ResponseWriter, r *http.Request) {
		s.State.HideLowerThird()
		ok(w)
	})
	m.HandleFunc("POST /api/obs/test", func(w http.ResponseWriter, r *http.Request) {
		var o store.OBS
		if !decode(w, r, &o) {
			return
		}
		if o.Host == "" || o.Port == 0 || !isLoopback(r.RemoteAddr) {
			// Nothing sent, or a phone, which never sees the password: test the saved settings.
			o = s.Store.Settings().OBS
		}
		res := map[string]any{"connected": true, "error": ""}
		if err := obsws.Test(obsws.Config{Host: o.Host, Port: o.Port, Password: o.Password}); err != nil {
			res["connected"], res["error"] = false, err.Error()
		}
		reply(w, res)
	})
	m.HandleFunc("POST /api/demo", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			On bool `json:"on"`
		}
		if !decode(w, r, &req) {
			return
		}
		s.State.SetDemo(req.On)
		ok(w)
	})

	m.HandleFunc("GET /api/groups", s.listGroups)
	m.HandleFunc("POST /api/groups", s.addGroup)
	m.HandleFunc("PUT /api/groups/{id}", s.putGroup)
	m.HandleFunc("DELETE /api/groups/{id}", s.deleteGroup)
	m.HandleFunc("GET /api/groups/{id}/players", s.listPlayers)
	m.HandleFunc("POST /api/groups/{id}/players", s.addPlayer)
	m.HandleFunc("PUT /api/groups/{id}/players/{pid}", s.putPlayer)
	m.HandleFunc("DELETE /api/groups/{id}/players/{pid}", s.deletePlayer)
	m.HandleFunc("POST /api/groups/{id}/players/import", s.importPlayers)
	m.HandleFunc("POST /api/groups/{id}/players/{pid}/link", s.linkPlayer)
	m.HandleFunc("DELETE /api/groups/{id}/players/{pid}/link", s.unlinkPlayer)
	m.HandleFunc("POST /api/groups/{id}/players/from-fpb", s.playerFromFPB)
	m.HandleFunc("GET /api/groups/{id}/sponsors", s.listSponsors)
	m.HandleFunc("POST /api/groups/{id}/sponsors", s.addSponsor)
	m.HandleFunc("PUT /api/groups/{id}/sponsors", s.orderSponsors)
	m.HandleFunc("DELETE /api/groups/{id}/sponsors/{sid}", s.deleteSponsor)

	m.HandleFunc("GET /api/fpb/teams", func(w http.ResponseWriter, r *http.Request) {
		s.proxy(w, fpb.TeamsPath(r.URL.Query().Get("name")))
	})
	m.HandleFunc("GET /api/fpb/teams/{id}/next-games", func(w http.ResponseWriter, r *http.Request) {
		if id, ok := teamID(w, r); ok {
			s.proxy(w, fpb.NextGamesPath(id))
		}
	})
	m.HandleFunc("GET /api/fpb/teams/{id}/roster", func(w http.ResponseWriter, r *http.Request) {
		if id, ok := teamID(w, r); ok {
			s.proxy(w, fpb.RosterPath(id))
		}
	})

	m.HandleFunc("POST /api/club/setup", s.clubSetup)
	m.HandleFunc("POST /api/club/crest", s.clubCrest)
	m.HandleFunc("DELETE /api/club/crest", func(w http.ResponseWriter, r *http.Request) { s.setCrest(w, store.DefaultCrest) })
	m.HandleFunc("POST /api/overlay/photo", s.overlayPhoto)
	m.HandleFunc("DELETE /api/overlay/photo", func(w http.ResponseWriter, r *http.Request) { s.setPhoto(w, "") })

	m.HandleFunc("GET /api/game", func(w http.ResponseWriter, r *http.Request) { reply(w, s.Store.Game()) })
	m.HandleFunc("PUT /api/game", s.putGame)
	m.HandleFunc("POST /api/game/opponent-logo", s.opponentLogo)
	m.HandleFunc("POST /api/game/reset", func(w http.ResponseWriter, r *http.Request) {
		s.newGameState()
		ok(w)
	})
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if !s.localHost(r) {
		// Any other Host is a page that pointed its own name at this PC (DNS rebinding).
		w.WriteHeader(http.StatusForbidden)
		return
	}
	if !s.sameSite(w, r) || !s.allowed(w, r) || !s.fpbGate(w, r) {
		return
	}
	s.mux.ServeHTTP(w, r)
	// Settings, groups and the game feed the overlay: refresh after any write.
	if r.Method != http.MethodGet && strings.HasPrefix(r.URL.Path, "/api/") {
		s.SyncGame()
		s.SyncPromo()
	}
}

// fpbGate answers 404 on the routes that only make sense for a club the FPB
// covers (Portuguese basketball), so no other club reaches the FPB at all.
// The escalão routes also need the escalão itself to be basketball, except
// for the shared group, which follows the club.
func (s *Server) fpbGate(w http.ResponseWriter, r *http.Request) bool {
	p := r.URL.Path
	offered := true
	switch {
	case strings.HasPrefix(p, "/api/fpb/") || p == "/api/club/setup":
		offered = s.fpbOffered()
	case strings.HasPrefix(p, "/api/groups/") && (strings.HasSuffix(p, "/players/import") || strings.HasSuffix(p, "/players/from-fpb") || strings.HasSuffix(p, "/link")):
		id, _, _ := strings.Cut(strings.TrimPrefix(p, "/api/groups/"), "/")
		if g, err := s.Store.Group(id); id == store.Shared {
			offered = s.fpbOffered()
		} else if err == nil { // else the handler answers its own 404
			offered = s.fpbOfferedFor(g)
		}
	}
	if !offered {
		fail(w, http.StatusNotFound, noFPB.Error())
	}
	return offered
}

// allowed applies the PIN rule: /api/* from other devices needs the PIN
// (cookie "pin" or header X-PIN), even after phone access is turned off,
// since the server keeps listening on every interface until it restarts.
// The pages hold no data and the PC itself never needs the PIN.
func (s *Server) allowed(w http.ResponseWriter, r *http.Request) bool {
	set := s.Store.Settings()
	if isLoopback(r.RemoteAddr) || !strings.HasPrefix(r.URL.Path, "/api/") {
		return true
	}
	pin := r.Header.Get("X-PIN")
	if c, err := r.Cookie("pin"); err == nil && pin == "" {
		pin = c.Value
	}
	if set.PIN != "" && subtle.ConstantTimeCompare([]byte(pin), []byte(set.PIN)) == 1 {
		return true
	}
	if pin != "" {
		// One wrong PIN per second, across all requests, so 4 digits can't be guessed quickly.
		s.failMu.Lock()
		time.Sleep(time.Second)
		s.failMu.Unlock()
	}
	fail(w, http.StatusUnauthorized, i18n.T("api.pin_errado"))
	return false
}

// localHost reports whether the Host names this PC: localhost, a loopback
// address or, with phone access on, an address of this PC.
func (s *Server) localHost(r *http.Request) bool {
	host := r.Host
	if h, _, err := net.SplitHostPort(r.Host); err == nil {
		host = h
	}
	return host == "localhost" || net.ParseIP(host).IsLoopback() || s.Store.Settings().PhoneAccess && isLocalIP(host)
}

// sameSite refuses API writes another web page could make: an Origin of
// another site and body types a plain HTML form can send (multipart only
// where uploads use it).
func (s *Server) sameSite(w http.ResponseWriter, r *http.Request) bool {
	if r.Method == http.MethodGet || r.Method == http.MethodHead || !strings.HasPrefix(r.URL.Path, "/api/") {
		return true
	}
	if o := r.Header.Get("Origin"); o != "" {
		if u, err := url.Parse(o); err != nil || u.Host != r.Host {
			fail(w, http.StatusForbidden, i18n.T("api.outra_pagina"))
			return false
		}
	}
	ct, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	upload := r.Method == http.MethodPost && (r.URL.Path == "/api/game/opponent-logo" || r.URL.Path == "/api/club/crest" || r.URL.Path == "/api/overlay/photo" || r.URL.Path == "/api/promo" || r.URL.Path == "/api/youtube/thumbnail" ||
		strings.HasPrefix(r.URL.Path, "/api/groups/") && strings.HasSuffix(r.URL.Path, "/sponsors") || manualUpload(r.URL.Path))
	if ct != "application/json" && !(upload && ct == "multipart/form-data") {
		fail(w, http.StatusUnsupportedMediaType, i18n.T("api.tipo_invalido"))
		return false
	}
	return true
}

var interfaceAddrs = net.InterfaceAddrs // tests stand in a LAN address

// isLocalIP reports whether ip is loopback or an address of this PC.
func isLocalIP(ip string) bool {
	p := net.ParseIP(ip)
	if p == nil {
		return false
	}
	if p.IsLoopback() {
		return true
	}
	addrs, _ := interfaceAddrs()
	for _, a := range addrs {
		if n, ok := a.(*net.IPNet); ok && n.IP.Equal(p) {
			return true
		}
	}
	return false
}

// LanIP is the first private IPv4 address, for the phone link.
func LanIP() string {
	addrs, _ := interfaceAddrs()
	for _, a := range addrs {
		if n, ok := a.(*net.IPNet); ok && n.IP.IsPrivate() && n.IP.To4() != nil {
			return n.IP.String()
		}
	}
	return ""
}

func isLoopback(addr string) bool {
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		return false
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

var (
	ssePrefix = []byte("event: state\ndata: ")
	sseSuffix = []byte("\n\n")
	ssePing   = []byte(": ping\n\n")
)

func (s *Server) events(w http.ResponseWriter, r *http.Request) {
	fl, okf := w.(http.Flusher)
	if !okf {
		fail(w, http.StatusInternalServerError, i18n.T("api.sem_streaming"))
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	ch, cancel := s.State.Subscribe()
	defer cancel()
	send := func() {
		w.Write(ssePrefix)
		w.Write(s.State.JSON())
		w.Write(sseSuffix)
		fl.Flush()
	}
	send()
	ping := time.NewTicker(15 * time.Second)
	defer ping.Stop()
	pace := time.NewTimer(50 * time.Millisecond)
	if !pace.Stop() {
		<-pace.C
	}
	defer pace.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-ch:
			send()
			// At most 20 messages a second; changes meanwhile wait in ch.
			pace.Reset(50 * time.Millisecond)
			select {
			case <-r.Context().Done():
				return
			case <-pace.C:
			}
		case <-ping.C:
			w.Write(ssePing)
			fl.Flush()
		}
	}
}

func (s *Server) status(w http.ResponseWriter, r *http.Request) {
	reachable, cachedAt := s.FPB.Status()
	var cached *time.Time
	if !cachedAt.IsZero() {
		cached = &cachedAt
	}
	// The setting only reaches the network at the next start: no address before that.
	phone := s.Store.Settings().PhoneAccess
	lan := ""
	if phone && s.LAN {
		if ip := LanIP(); ip != "" {
			lan = fmt.Sprintf("http://%s:%d/painel", ip, s.Port)
		}
	}
	reply(w, map[string]any{
		"version":          s.Version,
		"port":             s.Port,
		"overlay_url":      fmt.Sprintf("http://127.0.0.1:%d/overlay", s.Port),
		"lan_url":          lan,
		"lan_restart":      phone && !s.LAN,
		"box":              s.State.Snapshot().Box,
		"obs":              s.obsStatus(),
		"youtube":          s.ytStatus(isLoopback(r.RemoteAddr)),
		"fpb":              map[string]any{"reachable": reachable, "cached_at": cached},
		"club_setup":       s.progress(),
		"timezone":         s.zone().String(),
		"update":           s.updateStatus(isLoopback(r.RemoteAddr)),
		"update_check_ask": s.updateCheckAsk(isLoopback(r.RemoteAddr)),
		"feedback":         s.FeedbackURL != "",
		"data_dir":         s.Store.Dir,
		// The panel offers the desktop shortcut on the PC itself only.
		"shortcut":  s.Shortcut != nil && isLoopback(r.RemoteAddr),
		"autostart": s.Autostart != nil && isLoopback(r.RemoteAddr),
		// This system can start OBS, and close it, by itself.
		"obs_app":   s.OBSApp.Start != nil,
		"obs_close": s.OBSApp.Close != nil,
		"os":        runtime.GOOS,
		"uploads":   s.uploads.Status(),
	})
}

func (s *Server) putSettings(w http.ResponseWriter, r *http.Request) {
	req := s.Store.Settings()
	if !decode(w, r, &req) {
		return
	}
	if req.PhoneAccess && !fourDigits(req.PIN) {
		fail(w, http.StatusBadRequest, i18n.T("api.pin_4"))
		return
	}
	if req.FPBBaseURL == "" {
		req.FPBBaseURL = store.DefaultSettings().FPBBaseURL
	}
	req.Overlay.Clean()
	req.Lang = i18n.Clean(req.Lang)
	if err := checkClub(&req.Club); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	var old store.Settings
	set, err := s.Store.UpdateSettings(func(cur *store.Settings) {
		old = *cur
		// The panel owns the rest; these change elsewhere meanwhile.
		req.BoxAddress, req.ClubSetup, req.ClubTeams, req.ClubSeason = cur.BoxAddress, cur.ClubSetup, cur.ClubTeams, cur.ClubSeason
		if !slices.Contains(store.Inputs, req.Input) {
			req.Input = store.Inputs[0]
		}
		req.Overlay.Photo = cur.Overlay.Photo // /api/overlay/photo owns it
		req.Overlay.BackLine = cutRunes(strings.Join(strings.Fields(req.Overlay.BackLine), " "), maxBackLine)
		req.DesktopShortcut, req.StartWithWindows, req.FirstSetup = cur.DesktopShortcut, cur.StartWithWindows, cur.FirstSetup
		req.UpdateAsked = cur.UpdateAsked // /api/update/ask owns it
		req.OBS.SetupAt = cur.OBS.SetupAt
		req.Club.Crest = cur.Club.Crest // /api/club/crest owns it
		req.Stream = cur.Stream         // /api/stream owns it
		cleanSerial(&req.Serial, cur.Serial, isLoopback(r.RemoteAddr))
		if !isLoopback(r.RemoteAddr) {
			// What starts programs on the PC, or reaches OBS, is set on the PC only.
			req.OBS.Host, req.OBS.Port, req.OBS.Password = cur.OBS.Host, cur.OBS.Port, cur.OBS.Password
			req.OBS.Launch, req.OBS.CloseOnExit = cur.OBS.Launch, cur.OBS.CloseOnExit
		}
		req.OBS.CameraFull = cur.OBS.CameraFull
		if req.OBS.CameraSource != cur.OBS.CameraSource {
			req.OBS.CameraFull = nil // refit the new camera
		}
		// Configurar OBS owns the cameras and their scenes.
		req.OBS.Cameras, req.OBS.GraphicsScene, req.OBS.CameraFulls = cur.OBS.Cameras, cur.OBS.GraphicsScene, cur.OBS.CameraFulls
		if req.OBS.CameraSource != cur.OBS.CameraSource && len(req.OBS.Cameras) > 0 {
			req.OBS.Cameras = slices.Clone(req.OBS.Cameras)
			req.OBS.Cameras[0].Source, req.OBS.Cameras[0].Vdo = req.OBS.CameraSource, ""
		}
		if req.OBS.CameraFit != "fill" {
			req.OBS.CameraFit = "contain"
		}
		if req.OBS.TimeoutCamera < 0 || req.OBS.TimeoutCamera > store.MaxCameras {
			req.OBS.TimeoutCamera = 0
		}
		if req.OBS.ScreenCameras == nil {
			req.OBS.ScreenCameras = cur.OBS.ScreenCameras // a page from before screen_cameras
		} else {
			req.OBS.ScreenCameras = cleanScreenCameras(req.OBS.ScreenCameras)
		}
		*cur = req
	})
	if !s.save(w, err) {
		return
	}
	if old.Lang != set.Lang {
		name, short := i18n.T("jogo.casa"), i18n.T("jogo.casa_sigla")
		i18n.SetLang(set.Lang)
		if set.Club.Name == name && set.Club.Short == short {
			// A club not named yet takes the stand-in name of the new language.
			renamed, err := s.Store.UpdateSettings(func(cur *store.Settings) {
				if cur.Club.Name == name && cur.Club.Short == short {
					cur.Club.Name, cur.Club.Short = i18n.T("jogo.casa"), i18n.T("jogo.casa_sigla")
				}
			})
			if err != nil {
				s.Log(err.Error())
			} else {
				set = renamed
			}
		}
		s.refreshNextInBackground() // its note is kept in words, and it redraws the game
	}
	if old.AutoScreens != set.AutoScreens {
		s.State.SetScreen("", set.AutoScreens)
	}
	if old.Input != set.Input && s.UseInput != nil {
		s.UseInput(set.Input)
	} else if set.Input == "serial" && old.Serial != set.Serial && s.RestartInput != nil {
		s.RestartInput()
	}
	if set.UpdateCheck && !old.UpdateCheck {
		select {
		case s.updateNow <- struct{}{}:
		default:
		}
	}
	if old.PhoneAccess != set.PhoneAccess {
		s.Log(i18n.T("log.telemovel_depois"))
	}
	reply(w, forCaller(set, r))
}

// words is /i18n.js: window.I18N, every string of the panel and the overlay
// in settings.lang, with pt under it, so the pages have them before they draw,
// window.HS_TZ, the club's time zone, and window.HS_LANGS, the languages shipped.
func (s *Server) words(w http.ResponseWriter, r *http.Request) {
	lang, b, err := i18n.WordsJSON()
	if err != nil {
		fail(w, http.StatusInternalServerError, err.Error())
		return
	}
	zoneName := s.zone().String()
	key := lang + "\x00" + zoneName
	var asset *wordsAsset
	if v, ok := s.wordsCache.Load(key); ok {
		asset = v.(*wordsAsset)
	} else {
		zone, _ := json.Marshal(zoneName)
		langs, _ := json.Marshal(i18n.Languages())
		// The club's time zone, for the dates and times the pages draw.
		raw := make([]byte, 0, len(b)+len(zone)+len(langs)+64)
		raw = append(raw, "window.I18N = "...)
		raw = append(raw, b...)
		raw = append(raw, ";\nwindow.HS_TZ = "...)
		raw = append(raw, zone...)
		raw = append(raw, ";\nwindow.HS_LANGS = "...)
		raw = append(raw, langs...)
		raw = append(raw, ";\n"...)
		asset = &wordsAsset{
			etag: makeETag(raw),
			raw:  raw,
			gz:   gzipBytes(raw),
		}
		s.wordsCache.Store(key, asset)
	}
	w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("ETag", asset.etag)
	w.Header().Set("Vary", "Accept-Encoding")
	if etagMatches(r.Header.Get("If-None-Match"), asset.etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	if acceptsGzip(r) && len(asset.gz) > 0 {
		w.Header().Set("Content-Encoding", "gzip")
		w.Header().Set("Content-Length", strconv.Itoa(len(asset.gz)))
		w.Write(asset.gz)
		return
	}
	w.Header().Set("Content-Length", strconv.Itoa(len(asset.raw)))
	w.Write(asset.raw)
}

func makeETag(b []byte) string {
	sum := sha256.Sum256(b)
	return `"` + hex.EncodeToString(sum[:8]) + `"`
}

func gzipBytes(b []byte) []byte {
	var buf bytes.Buffer
	zw := gzip.NewWriter(&buf)
	if _, err := zw.Write(b); err != nil {
		return nil
	}
	if err := zw.Close(); err != nil {
		return nil
	}
	return buf.Bytes()
}

func acceptsGzip(r *http.Request) bool {
	return r.Header.Get("Range") == "" && strings.Contains(r.Header.Get("Accept-Encoding"), "gzip")
}

func etagMatches(inm, etag string) bool {
	if inm == "" {
		return false
	}
	if strings.TrimSpace(inm) == "*" {
		return true
	}
	for part := range strings.SplitSeq(inm, ",") {
		p := strings.TrimSpace(part)
		p = strings.TrimPrefix(p, "W/")
		if p == etag {
			return true
		}
	}
	return false
}

func compressibleExt(ext string) bool {
	switch ext {
	case ".js", ".css", ".html", ".json", ".svg", ".webmanifest", ".txt":
		return true
	}
	return false
}

// serveCachedAsset serves an embedded file from s.Files with a content ETag
// and optional gzip compression for compressible text assets. Returns false
// when the path is not a regular file in s.Files or has a Range request so
// http.FileServerFS handles directories, 404s and ranges.
func (s *Server) serveCachedAsset(w http.ResponseWriter, r *http.Request, name, forcedType string) bool {
	if r.Header.Get("Range") != "" || s.Files == nil || !fs.ValidPath(name) {
		return false
	}
	var asset *staticAsset
	if v, ok := s.staticCache.Load(name); ok {
		asset = v.(*staticAsset)
	} else {
		info, err := fs.Stat(s.Files, name)
		if err != nil || info.IsDir() {
			return false
		}
		raw, err := fs.ReadFile(s.Files, name)
		if err != nil {
			return false
		}
		ext := strings.ToLower(path.Ext(name))
		ctype := mime.TypeByExtension(ext)
		if ctype == "" {
			ctype = http.DetectContentType(raw)
		}
		var gz []byte
		if len(raw) >= 512 && compressibleExt(ext) {
			gz = gzipBytes(raw)
		}
		asset = &staticAsset{
			etag:  makeETag(raw),
			ctype: ctype,
			raw:   raw,
			gz:    gz,
		}
		s.staticCache.Store(name, asset)
	}
	if forcedType != "" {
		w.Header().Set("Content-Type", forcedType)
	} else {
		w.Header().Set("Content-Type", asset.ctype)
	}
	w.Header().Set("ETag", asset.etag)
	if len(asset.gz) > 0 {
		w.Header().Set("Vary", "Accept-Encoding")
	}
	if etagMatches(r.Header.Get("If-None-Match"), asset.etag) {
		w.WriteHeader(http.StatusNotModified)
		return true
	}
	if len(asset.gz) > 0 && acceptsGzip(r) {
		w.Header().Set("Content-Encoding", "gzip")
		w.Header().Set("Content-Length", strconv.Itoa(len(asset.gz)))
		if r.Method != http.MethodHead {
			w.Write(asset.gz)
		}
		return true
	}
	w.Header().Set("Content-Length", strconv.Itoa(len(asset.raw)))
	if r.Method != http.MethodHead {
		w.Write(asset.raw)
	}
	return true
}

// forCaller hides the OBS password from other devices: OBS's server listens
// on the whole network, and the password is all that guards it. The stream
// key and each phone camera's stream id stay off them too; has_vdo tells
// the panel which cameras are phones.
func forCaller(set store.Settings, r *http.Request) store.Settings {
	here := isLoopback(r.RemoteAddr)
	if !here {
		set.OBS.Password, set.Stream.Key = "", ""
	}
	// A copy: the store shares its slice.
	set.OBS.Cameras = slices.Clone(set.OBS.Cameras)
	for i := range set.OBS.Cameras {
		c := &set.OBS.Cameras[i]
		c.HasVdo = c.Vdo != ""
		if !here {
			c.Vdo = ""
		}
	}
	return set
}

// maxBackLine fits the line under VOLTAMOS JÁ on one row.
const maxBackLine = 60

func fourDigits(pin string) bool {
	if len(pin) != 4 {
		return false
	}
	for _, c := range pin {
		if c < '0' || c > '9' {
			return false
		}
	}
	return true
}

func (s *Server) screen(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Screen string `json:"screen"`
		Auto   *bool  `json:"auto"`
	}
	if !decode(w, r, &req) {
		return
	}
	auto := s.State.Snapshot().Screen.Auto
	if req.Auto != nil {
		auto = *req.Auto
	}
	if g := s.State.Snapshot().Game; req.Screen == "proximo" && g.Next == nil {
		fail(w, http.StatusBadRequest, i18n.T("api.sem_proximo", "motivo", g.NextNote))
		return
	}
	if err := s.State.SetScreen(req.Screen, auto); err != nil {
		fail(w, http.StatusBadRequest, i18n.T("api.ecra_desconhecido", "ecra", req.Screen))
		return
	}
	if req.Auto != nil {
		s.Store.UpdateSettings(func(set *store.Settings) { set.AutoScreens = auto })
	}
	resp := map[string]any{"ok": true}
	if s.Store.Settings().OBS.Enabled && req.Screen != "" {
		if err := s.followCamera(); err != nil {
			resp["obs_error"] = err.Error()
		}
	}
	reply(w, resp)
}

func (s *Server) lowerThird(w http.ResponseWriter, r *http.Request) {
	var req struct {
		PlayerID  string `json:"player_id"`
		Type      string `json:"type"`
		FirstName string `json:"first_name"`
		LastName  string `json:"last_name"`
		Label     string `json:"label"`
		Seconds   int    `json:"seconds"`
	}
	if !decode(w, r, &req) {
		return
	}
	if req.Seconds <= 0 {
		req.Seconds = 8
	}
	lt := state.LowerThird{Type: "comentador", FirstName: req.FirstName, LastName: req.LastName, Label: req.Label}
	if req.PlayerID != "" {
		game := s.Store.Game()
		g, err := s.Store.Group(game.GroupID)
		p := findPlayer(g.Players, req.PlayerID)
		if err != nil || p == nil {
			fail(w, http.StatusNotFound, i18n.T("api.jogador_fora_escalao"))
			return
		}
		number := p.Number
		for _, e := range game.Squad {
			if e.PlayerID == p.ID && e.Number != "" {
				number = e.Number
			}
		}
		first, last, _ := strings.Cut(strings.TrimSpace(p.DisplayName), " ")
		lt = state.LowerThird{Type: "jogador", Number: number, FirstName: first, LastName: strings.TrimSpace(last), PhotoURL: p.PhotoURL}
	} else if req.Type != "comentador" {
		fail(w, http.StatusBadRequest, i18n.T("api.rodape_sem_nome"))
		return
	}
	s.State.ShowLowerThird(lt, time.Duration(req.Seconds)*time.Second)
	ok(w)
}

// Helpers.

func reply(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}

func replyCode(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

func ok(w http.ResponseWriter) { reply(w, map[string]bool{"ok": true}) }

func fail(w http.ResponseWriter, code int, msg string) {
	replyCode(w, code, map[string]string{"error": msg})
}

func decode(w http.ResponseWriter, r *http.Request, v any) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(v); err != nil {
		fail(w, http.StatusBadRequest, i18n.T("api.pedido_invalido", "err", err))
		return false
	}
	return true
}

// save turns a store error into a reply; true when there was none.
func (s *Server) save(w http.ResponseWriter, err error) bool {
	switch {
	case err == nil:
		return true
	case errors.Is(err, store.ErrNotFound):
		fail(w, http.StatusNotFound, i18n.T("api.nao_encontrado"))
	case errors.As(err, new(userError)):
		fail(w, http.StatusBadRequest, err.Error())
	default:
		s.Log(i18n.T("log.erro_a_guardar", "err", err))
		fail(w, http.StatusInternalServerError, i18n.T("api.nao_guardei", "err", err))
	}
	return false
}

// userError is a mistake in the request, shown to the volunteer as is.
type userError string

func (e userError) Error() string { return string(e) }
