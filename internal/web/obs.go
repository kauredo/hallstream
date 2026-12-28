package web

import (
	"cmp"
	"context"
	"errors"
	"maps"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/kauredo/hallstream/internal/i18n"
	"github.com/kauredo/hallstream/internal/obsapp"
	"github.com/kauredo/hallstream/internal/obsws"
	"github.com/kauredo/hallstream/internal/store"
	"github.com/kauredo/hallstream/internal/youtube"
	"rsc.io/qr"
)

// errNotLive: OBS took StartStream but never sent, as when a YouTube account
// linked in OBS has no broadcast and OBS shows a message on the PC.
var errNotLive error = i18n.Key("api.obs.nao_transmitiu")

// startPolls times 300 ms is how long a start waits for OBS to send: the
// connection to YouTube comes first.
var startPolls = 100

// fitWait is how long a setup's fit waits between tries for a new camera's picture.
var fitWait = 1500 * time.Millisecond

// obsHealth is the last health check: what is missing or wrong in OBS.
type obsHealth struct {
	Checked  bool     `json:"checked"`
	Ready    bool     `json:"ready"`
	Problems []string `json:"problems"`
}

func obsConfig(o store.OBS) obsws.Config {
	return obsws.Config{Host: o.Host, Port: o.Port, Password: o.Password}
}

// local: OBS runs on this PC, so its files and process are the program's to touch.
func local(host string) bool {
	if host == "" || host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// want is the setup's aim: the saved scenes and cameras, with camera as
// camera 1's choice ("" for the saved one) and old the camera before it
// ("" for the saved one).
func (s *Server) want(o store.OBS, camera, old string) obsws.Want {
	w := obsws.Want{OverlayURL: obsws.OverlayURL(s.Port), OverlayPorts: [2]int{FirstPort, LastPort},
		Graphics: o.GraphicsScene}
	for i, c := range o.CameraList() {
		wc := obsws.WantCamera{Choice: "source:" + c.Source, Scene: c.Scene, Vdo: c.Vdo}
		if i == 0 {
			switch {
			case camera != "":
				wc.Choice, wc.Vdo = camera, ""
			case c.Source == "":
				wc.Choice = ""
			}
			wc.Old = cmp.Or(old, o.CameraSource)
		}
		w.Cameras = append(w.Cameras, wc)
	}
	return w
}

func (s *Server) obsRoutes() {
	m := s.mux
	m.HandleFunc("POST /api/obs/setup", s.obsSetup)
	// POST: listing devices may add and remove a hidden source in OBS.
	m.HandleFunc("POST /api/obs/cameras", func(w http.ResponseWriter, r *http.Request) {
		// Not during a setup, which may add the same hidden source.
		s.lockSetup()
		list, err := s.OBS.Cameras(obsConfig(s.Store.Settings().OBS))
		s.unlockSetup()
		if err != nil {
			fail(w, http.StatusBadGateway, err.Error())
			return
		}
		if list == nil {
			list = []obsws.Choice{}
		}
		reply(w, map[string]any{"cameras": list})
	})
	m.HandleFunc("GET /api/obs/cameras/{n}/qr.svg", s.phoneQR)
	m.HandleFunc("GET /api/obs/cameras/{n}/link", func(w http.ResponseWriter, r *http.Request) {
		id := s.phoneID(w, r)
		if id == "" {
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		reply(w, map[string]string{"link": obsws.VDOPush(id)})
	})
	m.HandleFunc("GET /api/obs/stream", func(w http.ResponseWriter, r *http.Request) { reply(w, s.streamState()) })
	m.HandleFunc("POST /api/obs/stream/start", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Test bool `json:"test"`
		}
		if !decode(w, r, &req) {
			return
		}
		if s.installing() {
			fail(w, http.StatusConflict, i18n.T("api.atualizacao.espere"))
			return
		}
		// Without YouTube, OBS sends to whatever it has: that is no test.
		if y := s.ytGet(); req.Test && (!y.connected() || s.ytExpired(y)) {
			fail(w, http.StatusConflict, errNoTest.Error())
			return
		}
		// A test over the game (or the reverse) would lose the one on air.
		if rec := s.ytOnAir(); rec != nil && rec.Test != req.Test {
			msg := i18n.T("api.obs.jogo_no_ar")
			if rec.Test {
				msg = i18n.T("api.obs.teste_no_ar")
			}
			fail(w, http.StatusConflict, msg)
			return
		}
		// With YouTube connected, the broadcast is ready before OBS sends.
		ctx, cancel := context.WithTimeout(r.Context(), time.Minute)
		err := s.ytGoLive(ctx, req.Test)
		cancel()
		if err != nil {
			code := http.StatusBadGateway
			if errors.Is(err, youtube.ErrReconnect) {
				code = http.StatusConflict
			}
			fail(w, code, err.Error())
			return
		}
		if !s.streamCall(w, s.OBS.StartStream, true, nil) {
			s.ytAbort()
		}
	})
	m.HandleFunc("POST /api/obs/stream/stop", func(w http.ResponseWriter, r *http.Request) {
		s.setStopAsked(true)
		if !s.streamCall(w, s.OBS.StopStream, false, s.ytEnd) {
			s.setStopAsked(false)
		}
	})
	m.HandleFunc("POST /api/system/autostart", s.autostart)
}

// phoneQR draws camera n's VDO.Ninja push link. The link lets whoever has
// it send a picture to that camera, so it sits behind the PIN and no cache.
func (s *Server) phoneQR(w http.ResponseWriter, r *http.Request) {
	id := s.phoneID(w, r)
	if id == "" {
		return
	}
	code, err := qr.Encode(obsws.VDOPush(id), qr.M)
	if err != nil {
		fail(w, http.StatusInternalServerError, i18n.T("api.promo.sem_qr", "err", err))
		return
	}
	w.Header().Set("Content-Type", "image/svg+xml")
	w.Header().Set("Content-Security-Policy", "script-src 'none'")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-store")
	w.Write(qrSVG(code))
}

// phoneID is the stream id of camera {n} in the path; with none it answers 404.
func (s *Server) phoneID(w http.ResponseWriter, r *http.Request) string {
	n, _ := strconv.Atoi(r.PathValue("n"))
	cams := s.Store.Settings().OBS.CameraList()
	if n < 1 || n > len(cams) || cams[n-1].Vdo == "" {
		http.NotFound(w, r)
		return ""
	}
	return cams[n-1].Vdo
}

// streamCall runs call on OBS, then done (when set), and answers with the
// new stream state. It reports whether OBS took the call.
func (s *Server) streamCall(w http.ResponseWriter, call func(obsws.Config) error, live bool, done func()) bool {
	cfg := obsConfig(s.Store.Settings().OBS)
	err := call(cfg)
	if errors.Is(err, obsws.ErrNoStreamKey) {
		fail(w, http.StatusConflict, err.Error())
		return false
	}
	if err != nil {
		fail(w, http.StatusBadGateway, err.Error())
		return false
	}
	if done != nil {
		done()
	}
	if live {
		return s.waitLive(w, cfg)
	}
	// OBS takes a moment to report the output as stopped.
	for range 10 {
		st, err := s.OBS.StreamStatus(cfg)
		if err != nil {
			break
		}
		s.setStream(&st)
		if !st.Active {
			break
		}
		time.Sleep(300 * time.Millisecond)
	}
	reply(w, s.streamState())
	return true
}

// waitLive waits for OBS to send after StartStream. A status read can fail
// while OBS connects, so only reads that worked count. Inactive reads are not
// kept meanwhile: a stale active status would end the new broadcast.
func (s *Server) waitLive(w http.ResponseWriter, cfg obsws.Config) bool {
	var last *obsws.Stream
	for range startPolls {
		if st, err := s.OBS.StreamStatus(cfg); err == nil {
			last = &st
			if st.Active {
				s.setStream(&st)
				break
			}
		}
		time.Sleep(300 * time.Millisecond)
	}
	if last != nil && !last.Active {
		if err := s.OBS.StopStream(cfg); err != nil {
			s.Log(i18n.T("log.obs.nao_parei", "err", err))
		}
		fail(w, http.StatusBadGateway, errNotLive.Error())
		return false
	}
	reply(w, s.streamState())
	return true
}

func (s *Server) streamState() map[string]any {
	s.obsMu.Lock()
	defer s.obsMu.Unlock()
	// lost: it was on air when OBS stopped answering, so nobody knows.
	lost := s.stream == nil && s.wasActive && !s.stopAsked
	return map[string]any{"known": s.stream != nil, "stream": s.stream, "dropped": s.dropped, "lost": lost, "youtube": s.ytSummary()}
}

func (s *Server) setStopAsked(v bool) {
	s.obsMu.Lock()
	defer s.obsMu.Unlock()
	s.stopAsked = v
}

// streamEvent takes a StreamStateChanged from the watch: a stop someone
// asked for inside OBS is not a dropped stream.
func (s *Server) streamEvent(state string) {
	s.obsMu.Lock()
	defer s.obsMu.Unlock()
	switch state {
	case obsws.StreamStopping:
		s.stopAsked, s.dropped = true, false
	case obsws.StreamStarting:
		s.stopAsked = false // dropped stays until a stream is on air: this try may fail
	}
}

// setStream keeps OBS's stream status. A stream that stops without
// Terminar (in OBS, or the connection lost) still ends the broadcast.
func (s *Server) setStream(st *obsws.Stream) {
	s.obsMu.Lock()
	was := s.stream != nil && s.stream.Active
	s.stream = st
	if st != nil {
		switch {
		case !s.wasActive && st.Active:
			s.dropped, s.stopAsked = false, false
		case s.wasActive && !st.Active && !s.stopAsked:
			s.dropped = true
		}
		s.wasActive = st.Active
	}
	s.obsMu.Unlock()
	switch {
	case was && st != nil && !st.Active:
		s.ytEnd()
	case st != nil && !st.Active:
		s.logsEnd(s.ytOnAir()) // it stopped while OBS couldn't be asked
	case !was && st != nil && st.Active:
		s.streamStarted(time.Now().Add(-time.Duration(st.DurationMS) * time.Millisecond))
	}
}

type setupReply struct {
	obsws.Report
	OK bool `json:"ok"`
	// Saved: the camera list the request sent is saved, so the panel
	// draws it from the settings; without it the panel keeps its rows.
	Saved bool `json:"saved"`
}

// setupCamera is one camera of the list Definições > Câmaras sends: its
// choice ("vdo:<id>" for a saved phone), its name on the panel, the saved
// camera it was, from 1 (0 for a new one), and whether it hides the corner
// graphics; a page without clean keeps the saved camera's.
type setupCamera struct {
	Choice string `json:"choice"`
	Label  string `json:"label"`
	Was    int    `json:"was"`
	Clean  *bool  `json:"clean"`
}

// maxCameraLabel is the longest name a camera's button takes.
const maxCameraLabel = 24

// checkCameras is what is wrong with the list, or "": it needs one to
// MaxCameras cameras, each saved camera at most once, a choice for every
// camera after the first, and no source or phone twice.
func checkCameras(list []setupCamera, saved []store.Camera) string {
	if len(list) < 1 || len(list) > store.MaxCameras {
		return i18n.T("api.obs.camaras_invalidas")
	}
	seen := map[int]bool{}
	picked := map[string]int{}
	for i, c := range list {
		if c.Was < 0 || c.Was > len(saved) || c.Was > 0 && seen[c.Was] {
			return i18n.T("api.obs.camaras_invalidas")
		}
		seen[c.Was] = true
		if i > 0 && c.Choice == "" {
			return i18n.T("api.obs.camara_por_escolher", "n", i+1)
		}
		key := c.Choice
		if id, ok := strings.CutPrefix(key, "vdo:"); ok {
			for _, q := range saved {
				if id != "" && q.Vdo == id {
					key = "source:" + q.Source
				}
			}
		}
		if !strings.HasPrefix(key, "source:") && !strings.HasPrefix(key, "vdo:") {
			continue
		}
		if n := picked[key]; n > 0 {
			return i18n.T("api.obs.camaras_repetidas", "n", n, "outra", i+1)
		}
		picked[key] = i + 1
	}
	return ""
}

// listCameras saves the camera list before a setup and returns what the
// setup aims for. A camera keeps its scene and, unchanged, its source and
// phone; a phone id the panel sends is used only when the server made it.
// A camera with a new pick to add keeps its source until the setup adds
// it, so a failed setup leaves the camera it had. Each screen camera (the
// time-out camera too) follows its camera, and is 0 when it was removed or
// was no saved camera. A list that moves or removes a camera forgets the
// camera the screen switch would put back, an index into the old list.
func (s *Server) listCameras(list []setupCamera) (obsws.Want, error) {
	var picks []string
	var olds []string
	moved := false
	set, err := s.Store.UpdateSettings(func(set *store.Settings) {
		o := &set.OBS
		old := o.CameraList()
		moved = len(list) != len(old)
		picks, olds = make([]string, len(list)), make([]string, len(list))
		var cams []store.Camera
		tcam := 0
		scams := map[string]int{}
		for i, r := range list {
			var p store.Camera
			if r.Was > 0 && r.Was <= len(old) {
				p = old[r.Was-1]
			}
			c := store.Camera{Scene: p.Scene, Label: cutRunes(strings.Join(strings.Fields(r.Label), " "), maxCameraLabel), Clean: p.Clean}
			if r.Clean != nil {
				c.Clean = *r.Clean
			}
			choice := r.Choice
			if id, ok := strings.CutPrefix(choice, "vdo:"); ok {
				choice = "vdo"
				for _, q := range old {
					if id != "" && q.Vdo == id {
						c.Source, c.Vdo, choice = q.Source, q.Vdo, "source:"+q.Source
					}
				}
			}
			switch name, ok := strings.CutPrefix(choice, "source:"); {
			case ok:
				c.Source = name
				if name == p.Source {
					c.Vdo = p.Vdo
				}
			case choice != "":
				picks[i] = choice
				c.Source, c.Vdo = p.Source, p.Vdo
			}
			if p.Source != "" && (c.Source != p.Source || picks[i] != "") {
				olds[i] = p.Source
			}
			if r.Was != i+1 {
				moved = true
			}
			if r.Was > 0 && r.Was == o.TimeoutCamera {
				tcam = i + 1
			}
			for k, n := range o.ScreenCameras {
				if r.Was > 0 && r.Was == n {
					scams[k] = i + 1
				}
			}
			cams = append(cams, c)
		}
		o.TimeoutCamera, scams["desconto"] = tcam, tcam
		o.ScreenCameras = scams
		o.Cameras = cams
		if o.CameraSource != cams[0].Source {
			o.CameraSource, o.CameraFull = cams[0].Source, nil
		}
	})
	if err != nil {
		return obsws.Want{}, err
	}
	if moved {
		s.liveMu.Lock()
		s.returnTo = 0
		s.liveMu.Unlock()
	}
	w := s.want(set.OBS, "", "")
	for i := range w.Cameras {
		if picks[i] != "" {
			w.Cameras[i].Choice, w.Cameras[i].Vdo = picks[i], ""
		}
		if olds[i] != "" {
			w.Cameras[i].Old = olds[i]
		}
	}
	return w, nil
}

// obsSetup is "Configurar OBS" (and "Reparar"): it reaches OBS, turning
// its WebSocket server on and starting it when needed, then sets it up.
func (s *Server) obsSetup(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Camera string `json:"camera"`
		// Old is the camera before the panel saved its form, to hide it.
		Old string `json:"old"`
		// Cameras, when sent, is the new camera list.
		Cameras []setupCamera `json:"cameras"`
	}
	if !decode(w, r, &req) {
		return
	}
	if req.Cameras != nil {
		if msg := checkCameras(req.Cameras, s.Store.Settings().OBS.CameraList()); msg != "" {
			fail(w, http.StatusBadRequest, msg)
			return
		}
	}
	if !s.tryLockSetup() {
		fail(w, http.StatusConflict, i18n.T("api.obs.a_configurar"))
		return
	}
	defer s.unlockSetup()
	here := isLoopback(r.RemoteAddr)
	// With OBS out of reach the list is not saved: the panel keeps it to send again.
	cfg, st, ok := s.reachOBS(here)
	if !ok {
		reply(w, setupReply{Report: obsws.Report{Steps: []obsws.Step{st}}})
		return
	}
	aim := s.want(s.Store.Settings().OBS, req.Camera, req.Old)
	if req.Cameras != nil {
		// Under switchMu, so no follow applies the old pick to the new list.
		s.switchMu.Lock()
		var err error
		if aim, err = s.listCameras(req.Cameras); err == nil {
			s.liveAgain()
			s.insetMoved(req.Cameras)
		}
		s.switchMu.Unlock()
		if !s.save(w, err) {
			return
		}
	}
	aim.Inset = s.insetShown()
	rep, err := s.OBS.Setup(cfg, aim, true, s.fitCamera)
	if err != nil {
		// The scenes made so far keep their names for the next run, and a
		// phone source made so far keeps its id; the other cameras, half set
		// up, stay as they were.
		names := obsws.Report{Graphics: rep.Graphics, Phones: rep.Phones}
		for _, c := range rep.Cameras {
			rc := obsws.ReportCamera{Scene: c.Scene}
			if _, ok := rep.Phones[c.Source]; ok {
				rc.Source = c.Source
			}
			names.Cameras = append(names.Cameras, rc)
		}
		if serr := s.saveCameras(names); serr != nil {
			s.Log(i18n.T("log.obs.erro", "err", serr))
		}
		replyCode(w, http.StatusBadGateway, map[string]any{"error": err.Error(), "saved": req.Cameras != nil})
		return
	}
	if !s.save(w, s.saveCameras(rep)) {
		return
	}
	rep.Steps = append([]obsws.Step{st}, rep.Steps...)
	if yt, on := s.ytSetupStep(); on {
		rep.Steps = append(rep.Steps, yt)
	}
	if rep.Ready {
		_, err := s.Store.UpdateSettings(func(set *store.Settings) {
			if set.OBS.SetupAt == "" {
				set.OBS.Launch = true
			}
			set.OBS.SetupAt = time.Now().Format(time.RFC3339)
			set.OBS.Enabled = true
		})
		if !s.save(w, err) {
			return
		}
	}
	s.checkOBS()
	s.insetAfterSetup()
	if !here {
		rep.Phones = nil // the stream ids are secrets; the panel asks for one camera's link behind the PIN
	}
	reply(w, setupReply{rep, rep.Ready, req.Cameras != nil})
}

// saveCameras keeps the graphics scene and the cameras' scenes and
// sources a setup ended with. Camera 1's source is also camera_source.
func (s *Server) saveCameras(rep obsws.Report) error {
	_, err := s.Store.UpdateSettings(func(set *store.Settings) {
		o := &set.OBS
		if rep.Graphics != "" {
			o.GraphicsScene = rep.Graphics
		}
		cams := o.CameraList()
		for i, c := range rep.Cameras[:min(len(rep.Cameras), len(cams))] {
			cams[i].Scene = cmp.Or(c.Scene, cams[i].Scene)
			// A phone's id goes with its source; another camera in its place drops it.
			if id, ok := rep.Phones[c.Source]; ok || c.Source != "" && cams[i].Source != "" && c.Source != cams[i].Source {
				cams[i].Vdo = id
			}
			cams[i].Source = cmp.Or(c.Source, cams[i].Source)
		}
		o.Cameras = cams
		if o.CameraSource != cams[0].Source {
			o.CameraSource, o.CameraFull = cams[0].Source, nil
		}
	})
	return err
}

// fitCamera keeps cam as camera n, in scene, and fits it. A camera just
// added may take a few seconds to send a picture.
func (s *Server) fitCamera(n int, scene, cam string) (err error) {
	rep := obsws.Report{Cameras: make([]obsws.ReportCamera, n)}
	rep.Cameras[n-1] = obsws.ReportCamera{Source: cam, Scene: scene}
	if err := s.saveCameras(rep); err != nil {
		return err
	}
	// A camera not fitted in its scene may sit there untransformed while its
	// saved placement still matches, so Check would never fit it.
	defer func() {
		if err != nil {
			s.forgetFull(n, cam)
		}
	}()
	_, err = s.Store.UpdateSettings(func(set *store.Settings) { set.OBS.Enabled = true })
	if err != nil {
		return err
	}
	if s.camErr != nil {
		return s.camErr
	}
	for i := 0; ; i++ {
		_, err = s.Camera.FitIn(scene, cam)
		if err == nil || i == 5 {
			return err
		}
		time.Sleep(fitWait)
	}
}

// forgetFull drops camera n's saved placement, so the next Check fits it.
func (s *Server) forgetFull(n int, source string) {
	_, err := s.Store.UpdateSettings(func(set *store.Settings) {
		o := &set.OBS
		if o.CameraFulls[source] != nil {
			o.CameraFulls = maps.Clone(o.CameraFulls)
			delete(o.CameraFulls, source)
		}
		if n == 1 {
			o.CameraFull = nil
		}
	})
	if err != nil {
		s.Log(i18n.T("log.camara.nao_guardei_posicao", "err", err))
	}
}

// reachOBS connects with the saved settings, or with the server settings in
// obs-websocket's own file. When OBS is closed and its server off, it turns
// the server on and starts OBS, but only for a request from the PC itself.
func (s *Server) reachOBS(here bool) (obsws.Config, obsws.Step, bool) {
	st := obsws.Step{ID: "websocket", Label: i18n.T("obs.setup.ligacao"), Result: "ok", Detail: i18n.T("obs.setup.ligacao_ok")}
	o := s.Store.Settings().OBS
	cfg := obsConfig(o)
	if cfg.Host == "" {
		cfg.Host = "127.0.0.1"
	}
	app := s.OBSApp
	mine := local(cfg.Host) && app.ConfigPath != ""
	var file obsapp.WebSocket
	if mine {
		var err error
		if file, err = obsapp.ReadWebSocket(app.ConfigPath); err != nil {
			s.Log(i18n.T("log.obs.erro", "err", err))
		} else if file.Enabled {
			cfg.Port, cfg.Password = file.Port, ""
			if file.Auth {
				cfg.Password = file.Password
			}
		}
	}
	keep := func() bool {
		_, err := s.Store.UpdateSettings(func(set *store.Settings) {
			set.OBS.Host, set.OBS.Port, set.OBS.Password, set.OBS.Enabled = cfg.Host, cfg.Port, cfg.Password, true
		})
		if err != nil {
			st.Result, st.Detail = "failed", i18n.T("obs.setup.nao_guardei_ligacao", "err", err)
		}
		return err == nil
	}
	err := obsws.Test(cfg)
	if err == nil {
		return cfg, st, keep()
	}
	addr := net.JoinHostPort(cfg.Host, strconv.Itoa(cfg.Port))
	byHand := i18n.T("obs.setup.a_mao")
	if !mine || !here || app.Running == nil || app.Start == nil {
		st.Result, st.Detail = "failed", i18n.T("obs.setup.nao_responde", "endereco", addr, "a_mao", byHand)
		return cfg, st, false
	}
	// Holding launchMu, so RunOBS can't start OBS between the check and the
	// file write.
	started, ok := func() (bool, bool) {
		s.launchMu.Lock()
		defer s.launchMu.Unlock()
		running, rerr := app.Running()
		switch {
		case rerr != nil:
			st.Result, st.Detail = "failed", i18n.T("obs.setup.nao_vi_aberto", "err", rerr)
			return false, false
		case running && file.Enabled:
			return false, true
		case running:
			st.Result, st.Detail = "failed", i18n.T("obs.setup.websocket_desligado", "a_mao", byHand)
			return false, false
		}
		if !file.Enabled {
			ws, err := obsapp.EnableWebSocket(app.ConfigPath)
			if err != nil {
				st.Result, st.Detail = "failed", i18n.T("obs.setup.nao_liguei_websocket", "err", err)
				return false, false
			}
			cfg.Port, cfg.Password = ws.Port, ws.Password
			st.Result, st.Detail = "fixed", i18n.T("obs.setup.liguei_websocket")
			s.Log(i18n.T("log.obs.liguei_websocket", "ficheiro", app.ConfigPath))
		}
		if !keep() {
			return false, false
		}
		s.Log(i18n.T("log.obs.a_abrir"))
		if err := app.Start(); err != nil {
			st.Result, st.Detail = "failed", err.Error()
			return false, false
		}
		return true, true
	}()
	if !ok {
		return cfg, st, false
	}
	if !started {
		// OBS is open with its server on: it may still be starting, as when
		// it opened with the program a moment ago.
		if err := waitOBS(cfg, 20*time.Second); err != nil {
			st.Result, st.Detail = "failed", i18n.T("obs.setup.nao_aceita", "err", err)
			return cfg, st, false
		}
		return cfg, st, keep()
	}
	if err := waitOBS(cfg, time.Minute); err != nil {
		st.Result, st.Detail = "failed", i18n.T("obs.setup.abriu_sem_resposta")
		return cfg, st, false
	}
	if st.Result == "ok" {
		st.Result = "fixed"
		st.Detail = ""
	} else {
		st.Detail += " "
	}
	st.Detail += i18n.T("obs.setup.abri")
	return cfg, st, true
}

// launchOBS starts OBS unless it is running; never two at once.
func (s *Server) launchOBS() error {
	s.launchMu.Lock()
	defer s.launchMu.Unlock()
	app := s.OBSApp
	if app.Running == nil || app.Start == nil {
		return i18n.Err("obs.nao_abre_sozinho")
	}
	running, err := app.Running()
	if err != nil || running {
		return err
	}
	s.Log(i18n.T("log.obs.a_abrir"))
	return app.Start()
}

// waitOBS tries to connect, waiting longer each time, until OBS answers.
func waitOBS(cfg obsws.Config, max time.Duration) error {
	end := time.Now().Add(max)
	wait := time.Second
	for {
		err := obsws.Test(cfg)
		if err == nil || time.Now().After(end) {
			return err
		}
		time.Sleep(wait)
		wait = min(wait*2, 8*time.Second)
	}
}

// checkOBS runs the health check now. Call it with setupOBSMu held.
func (s *Server) checkOBS() {
	o := s.Store.Settings().OBS
	h := obsHealth{Problems: []string{}}
	if o.Enabled {
		if rep, err := s.OBS.Setup(obsConfig(o), s.want(o, "", ""), false, nil); err == nil {
			h = obsHealth{true, rep.Ready, rep.Problems()}
		}
	}
	s.obsMu.Lock()
	s.health = h
	s.obsMu.Unlock()
}

// refreshOBS is checkOBS unless a setup is running, which checks at its end.
func (s *Server) refreshOBS() {
	if s.tryLockSetup() {
		s.checkOBS()
		s.unlockSetup()
	}
}

// lockSetup takes setupOBSMu and marks it held, so a camera health round
// stops before its next request. A round never takes setupOBSMu itself,
// so a setup never waits for one or fails because of one.
func (s *Server) lockSetup() {
	s.setupOBSMu.Lock()
	s.setupOn.Store(true)
}

func (s *Server) tryLockSetup() bool {
	if !s.setupOBSMu.TryLock() {
		return false
	}
	s.setupOn.Store(true)
	return true
}

func (s *Server) unlockSetup() {
	s.setupOn.Store(false)
	s.setupOBSMu.Unlock()
}

func (s *Server) obsStatus() map[string]any {
	connected, obsErr := s.OBS.Status()
	on := s.Store.Settings().OBS.Enabled
	s.obsMu.Lock()
	defer s.obsMu.Unlock()
	h, cams, skipped := s.health, s.camStates, s.skipped()
	if !connected || !on {
		cams, skipped = nil, nil
	}
	if !connected {
		h = obsHealth{Problems: []string{}}
	}
	if cams == nil {
		cams = []camState{}
	}
	return map[string]any{"connected": connected, "error": obsErr, "health": h, "stream": s.stream,
		"cameras": cams, "skipped": skipped}
}

// RunOBS starts OBS with the program when set to, then keeps the stream
// status and the health check up to date. It never returns.
func (s *Server) RunOBS() {
	if o := s.Store.Settings().OBS; o.Enabled && o.Launch && local(o.Host) && s.OBSApp.Start != nil {
		if err := s.launchOBS(); err != nil {
			s.Log(i18n.T("log.obs.nao_abri", "err", err))
		}
	}
	wait, n := time.Second, 0
	for {
		o := s.Store.Settings().OBS
		if !o.Enabled {
			s.setStream(nil)
			time.Sleep(5 * time.Second)
			continue
		}
		st, err := s.OBS.StreamStatus(obsConfig(o))
		if err != nil {
			s.setStream(nil)
			time.Sleep(wait)
			wait = min(wait*2, 10*time.Second)
			continue
		}
		wait = time.Second
		s.setStream(&st)
		if n++; n%10 == 0 {
			s.refreshOBS()
		}
		time.Sleep(3 * time.Second)
	}
}

// Streaming asks OBS whether the stream is live now.
func (s *Server) Streaming() bool {
	o := s.Store.Settings().OBS
	if !o.Enabled {
		return false
	}
	st, err := s.OBS.StreamStatus(obsConfig(o))
	if err != nil {
		s.obsMu.Lock()
		defer s.obsMu.Unlock()
		return s.stream != nil && s.stream.Active
	}
	return st.Active
}

// CloseOBS closes OBS when "Fechar o OBS ao sair" is on, ending the stream first.
func (s *Server) CloseOBS() {
	o := s.Store.Settings().OBS
	if !o.CloseOnExit || !local(o.Host) || s.OBSApp.Close == nil {
		return
	}
	cfg := obsConfig(o)
	live := false
	if st, err := s.OBS.StreamStatus(cfg); err == nil && st.Active {
		s.OBS.StopStream(cfg)
		for range 10 {
			st, err := s.OBS.StreamStatus(cfg)
			if live = err == nil && st.Active; !live {
				break
			}
			time.Sleep(500 * time.Millisecond)
		}
	}
	// Ending OBS by force is only for when no one is watching.
	if err := s.OBSApp.Close(!live); err != nil {
		s.Log(i18n.T("log.obs.nao_fechei", "err", err))
	}
}

// autostart is "Abrir com o Windows": a shortcut in the Startup folder.
func (s *Server) autostart(w http.ResponseWriter, r *http.Request) {
	var req struct {
		On bool `json:"on"`
	}
	if !decode(w, r, &req) {
		return
	}
	if !isLoopback(r.RemoteAddr) {
		fail(w, http.StatusForbidden, i18n.T("api.so_no_pc"))
		return
	}
	if s.Autostart == nil {
		fail(w, http.StatusNotImplemented, i18n.T("api.arranque_so_windows"))
		return
	}
	if err := s.Autostart(req.On); err != nil {
		s.Log(i18n.T("log.arranque_erro", "err", err))
		fail(w, http.StatusInternalServerError, i18n.T("api.nao_mudei_arranque", "err", err))
		return
	}
	_, err := s.Store.UpdateSettings(func(set *store.Settings) { set.StartWithWindows = req.On })
	if !s.save(w, err) {
		return
	}
	reply(w, map[string]any{"ok": true, "on": req.On})
}
