package web

import (
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"time"

	"github.com/kauredo/hallstream/internal/i18n"
	"github.com/kauredo/hallstream/internal/obsws"
	"github.com/kauredo/hallstream/internal/state"
	"github.com/kauredo/hallstream/internal/store"
)

// The time-out window, its timing and its curve are defined once, in
// overlay.css; the camera reads the same values.
var (
	cssPx     = regexp.MustCompile(`--(win-[xywh]):\s*([\d.]+)px`)
	cssMs     = regexp.MustCompile(`--t-squeeze:\s*([\d.]+)ms`)
	cssBezier = regexp.MustCompile(`--ease-in-out:\s*cubic-bezier\(([^)]*)\)`)
)

type squeezeTokens struct {
	win  obsws.Rect
	dur  time.Duration
	ease func(float64) float64
}

func readSqueeze(css string) (squeezeTokens, error) {
	var t squeezeTokens
	px := map[string]float64{}
	for _, m := range cssPx.FindAllStringSubmatch(css, -1) {
		px[m[1]], _ = strconv.ParseFloat(m[2], 64)
	}
	ms := cssMs.FindStringSubmatch(css)
	bz := cssBezier.FindStringSubmatch(css)
	if len(px) != 4 || ms == nil || bz == nil {
		return t, i18n.Err("log.camara.css_sem_janela")
	}
	var b [4]float64
	if n, _ := fmt.Sscanf(bz[1], "%g,%g,%g,%g", &b[0], &b[1], &b[2], &b[3]); n != 4 {
		return t, i18n.Err("log.camara.css_sem_ease")
	}
	d, _ := strconv.ParseFloat(ms[1], 64)
	t.win = obsws.Rect{X: px["win-x"], Y: px["win-y"], W: px["win-w"], H: px["win-h"]}
	t.dur = time.Duration(d * float64(time.Millisecond))
	t.ease = obsws.Bezier(b[0], b[1], b[2], b[3])
	return t, nil
}

func (s *Server) newCamera() {
	css, _ := fs.ReadFile(s.Files, "overlay/overlay.css")
	tok, err := readSqueeze(string(css))
	if err != nil {
		s.camErr = err
	}
	s.Camera = &obsws.Camera{
		OBS: s.OBS,
		Settings: func() obsws.CameraSettings {
			o := s.Store.Settings().OBS
			scene, source := s.liveScene(o)
			fulls := o.CameraFulls
			if f := o.FullFor(o.CameraSource); f != nil && fulls[o.CameraSource] == nil {
				// Camera 1 saved before camera_fulls: its placement is camera_full.
				fulls = maps.Clone(fulls)
				if fulls == nil {
					fulls = map[string]*obsws.Full{}
				}
				fulls[o.CameraSource] = f
			}
			return obsws.CameraSettings{
				Config:  obsws.Config{Host: o.Host, Port: o.Port, Password: o.Password},
				Enabled: o.Enabled, Source: source, Fit: o.CameraFit,
				TimeoutScene: o.TimeoutScene, GameScene: o.GameScene, Full: o.FullFor(source),
				Scene: scene, Fulls: fulls,
			}
		},
		Save: func(source string, f obsws.Full) {
			_, err := s.Store.UpdateSettings(func(set *store.Settings) {
				fulls := maps.Clone(set.OBS.CameraFulls)
				if fulls == nil {
					fulls = map[string]*obsws.Full{}
				}
				fulls[source] = &f
				set.OBS.CameraFulls = fulls
				if cameraOne(set.OBS, source) {
					set.OBS.CameraFull = &f
				}
			})
			if err != nil {
				s.Log(i18n.T("log.camara.nao_guardei_posicao", "err", err))
			}
		},
		Show: func(full, win *obsws.Rect) {
			if full == nil || win == nil {
				s.State.SetCamera(nil)
				return
			}
			s.State.SetCamera(&state.Camera{Full: state.Rect(*full), Window: state.Rect(*win)})
		},
		Window: tok.win,
		Dur:    tok.dur,
		Ease:   tok.ease,
		Step:   time.Second / 50,
	}
}

// cameraOne reports whether source is camera 1. With camera_source "" the
// automatic camera is, unless source is another camera's.
func cameraOne(o store.OBS, source string) bool {
	if o.CameraSource != "" {
		return source == o.CameraSource
	}
	return !slices.ContainsFunc(o.CameraList()[1:], func(c store.Camera) bool { return c.Source == source })
}

// followCamera moves the camera with the screen. The screen switch goes
// first, so the inset and the squeeze follow the camera that is live after it. The screen
// is read under switchMu, so a follow that waited there for another acts on
// the screen as it is now, never on one a newer follow has already left.
func (s *Server) followCamera() error {
	if s.camErr != nil {
		return s.camErr
	}
	s.switchMu.Lock()
	defer s.switchMu.Unlock()
	screen := s.State.Snapshot().Screen.Current
	terr := s.screenSwitch(screen)
	s.applyInset(s.State.Snapshot().OBS.LiveCamera, false)
	return errors.Join(terr, s.Camera.Follow(screen))
}

// screenSwitch puts the screen's camera (settings.obs.screen_cameras) on
// air at full screen as the screen starts, remembering the camera that was
// live unless one is remembered already, and puts that camera back, in the
// window, at the first screen without a camera. Repeating the same screen
// returns the last result; a switch skipped because OBS had not said which
// camera is live runs again once it has. The caller holds switchMu.
func (s *Server) screenSwitch(screen string) error {
	live := s.State.Snapshot().OBS.LiveCamera
	if screen == s.toScreen && !(s.toRetry && live != 0) {
		return s.toErr
	}
	left := s.toScreen
	s.toScreen, s.toRetry, s.toErr = screen, false, nil

	o := s.Store.Settings().OBS
	cams := o.CameraList()
	n := o.ScreenCameras[screen]
	if !o.Enabled || n < 1 || n > len(cams) {
		return s.switchBack(o, left, live)
	}
	if n == live {
		return nil
	}
	if legacy, _ := s.Camera.Legacy(); legacy {
		return nil
	}
	if cams[n-1].Scene == "" {
		return s.timeoutSkip(forScreen(screen,
			i18n.Err("log.camara.nada_sem_cena", "n", n), i18n.Err("log.camara.desconto_sem_cena", "n", n)))
	}
	if live == 0 {
		s.toRetry = true
		return s.timeoutSkip(forScreen(screen,
			i18n.Err("log.camara.nada_sem_live", "n", n), i18n.Err("log.camara.desconto_sem_live", "n", n)))
	}
	s.liveMu.Lock()
	first := s.returnTo == 0
	if first {
		s.returnTo = live
	}
	s.liveMu.Unlock()
	err := s.timeoutTo(n, cams[n-1], screen, forScreen(screen,
		i18n.Err("log.camara.nada_troca", "n", n), i18n.Err("log.camara.desconto_troca", "n", n)))
	if err != nil && first {
		s.liveMu.Lock()
		s.returnTo = 0
		s.liveMu.Unlock()
	}
	return err
}

// switchBack puts the remembered camera back on leaving screen left, and
// forgets it. The caller holds switchMu.
func (s *Server) switchBack(o store.OBS, left string, live int) error {
	s.liveMu.Lock()
	back := s.returnTo
	s.returnTo = 0
	s.liveMu.Unlock()
	cams := o.CameraList()
	switch {
	case back == 0 || back == live:
		return nil
	case !o.Enabled:
		return s.timeoutSkip(forScreen(left,
			i18n.Err("log.camara.nada_obs_desligado", "n", back), i18n.Err("log.camara.desconto_obs_desligado", "n", back)))
	case back > len(cams) || cams[back-1].Scene == "":
		return s.timeoutSkip(forScreen(left,
			i18n.Err("log.camara.nada_sem_volta", "n", back), i18n.Err("log.camara.desconto_sem_volta", "n", back)))
	}
	return s.timeoutTo(back, cams[back-1], left, forScreen(left,
		i18n.Err("log.camara.nada_volta", "n", back), i18n.Err("log.camara.desconto_volta", "n", back)))
}

// forScreen is nada's line on nada, else desconto's.
func forScreen(screen string, nada, desconto error) error {
	if screen == "nada" {
		return nada
	}
	return desconto
}

// timeoutTo switches to camera n for the screen switch on screen and logs
// done, or why it failed. The caller holds switchMu.
func (s *Server) timeoutTo(n int, cam store.Camera, screen string, done error) error {
	warning, err := s.switchTo(n, cam)
	if warning != "" {
		s.Log(i18n.T("log.camara.nao_pus", "camara", n, "err", warning))
	}
	if err != nil {
		s.toErr = forScreen(screen,
			i18n.Err("log.camara.nada_falhou", "err", err), i18n.Err("log.camara.desconto_falhou", "err", err))
		s.Log(s.toErr.Error())
		return s.toErr
	}
	s.Log(done.Error())
	return nil
}

// cleanScreenCameras keeps the entries for store.CameraScreens with a
// camera from 0 to MaxCameras.
func cleanScreenCameras(m map[string]int) map[string]int {
	out := map[string]int{}
	for k, n := range m {
		if slices.Contains(store.CameraScreens, k) && n >= 0 && n <= store.MaxCameras {
			out[k] = n
		}
	}
	return out
}

// timeoutSkip logs why the screen switch left a camera out and keeps it
// as the result. The caller holds switchMu.
func (s *Server) timeoutSkip(why error) error {
	s.toErr = why
	s.Log(why.Error())
	return why
}

// RunCamera keeps the OBS camera with the screen (automatic changes too) and
// refits it when the tablet's picture changes size, and tries a failed
// inset again every 4 s. It never returns.
func (s *Server) RunCamera() {
	if s.camErr != nil {
		s.Log(i18n.T("log.camara.erro", "err", s.camErr))
		return
	}
	ch, _ := s.State.Subscribe()
	check := time.NewTicker(4 * time.Second)
	refit := func() {
		if cur := s.State.Snapshot().Screen.Current; cur == "marcador" || cur == "nada" {
			s.Camera.Check()
		}
	}
	refit()
	for {
		select {
		case <-ch:
			s.followCamera()
		case <-check.C:
			refit()
			s.insetRetry()
		}
	}
}

// liveScene is the program scene and its camera's source when the program
// is a camera's scene, else "" and camera_source (the camera in whatever
// scene is on program).
func (s *Server) liveScene(o store.OBS) (scene, source string) {
	s.liveMu.Lock()
	program := s.program
	s.liveMu.Unlock()
	for _, c := range o.CameraList() {
		if c.Scene != "" && c.Scene == program {
			return c.Scene, c.Source
		}
	}
	return "", o.CameraSource
}

// liveIndex is the camera whose scene is scene, from 1, or 0. With one
// camera the old Hallstream scene counts as camera 1.
func liveIndex(o store.OBS, scene string) int {
	cams := o.CameraList()
	for i, c := range cams {
		if c.Scene != "" && c.Scene == scene {
			return i + 1
		}
	}
	if len(cams) == 1 && scene == obsws.SceneName {
		return 1
	}
	return 0
}

// cleanCamera is whether camera n, from 1, hides the corner graphics.
func cleanCamera(o store.OBS, n int) bool {
	cams := o.CameraList()
	return n > 0 && n <= len(cams) && cams[n-1].Clean
}

// programScene takes a program scene change from the watch.
func (s *Server) programScene(name string) { s.sceneSeen(name, true) }

// sceneSeen takes the program scene from the watch: a change (event), or
// the answer to its question. A change the panel asked for is crossed off
// expect. A camera scene the program did not switch to itself (a click in
// OBS, a scene renamed back) gets its camera placed for the screen, so one
// left in the window does not stay small. OBS sends each change about
// 300 ms after the switch, so while a later switch from the panel is still
// on its way an earlier scene does not become the program again.
func (s *Server) sceneSeen(name string, event bool) {
	o := s.Store.Settings().OBS
	n := liveIndex(o, name)
	s.liveMu.Lock()
	s.dropExpired()
	expected := false
	if event {
		i := slices.IndexFunc(s.expect, func(e pending) bool { return e.scene == name })
		if expected = i >= 0; expected {
			s.expect = s.expect[i+1:]
		} else {
			s.expect = nil // an OBS click; a switch whose event never came is over
			if name != s.onAir {
				s.returnTo = 0 // a switch made in OBS during a time-out stays
			}
		}
	}
	if len(s.expect) > 0 {
		s.liveMu.Unlock()
		return
	}
	changed := s.program != name
	s.program = name
	s.State.SetLiveCamera(n, cleanCamera(o, n))
	s.liveMu.Unlock()
	if !changed || expected || n == 0 || !o.Enabled || s.camErr != nil {
		return
	}
	cam := o.CameraList()[n-1]
	if cam.Scene != name {
		return // the old Hallstream scene: the camera follows the program scene
	}
	s.once(i18n.T("log.tarefa.cenas"), func() {
		if placed, _ := s.Camera.Place(cam.Scene, cam.Source, nil); placed != nil {
			s.Log(i18n.T("log.camara.nao_pus", "camara", n, "err", placed))
		}
	})
}

// pending is a scene the program switched to, waiting for its event until
// until.
type pending struct {
	scene string
	until time.Time
}

// expectFor is how long a switch waits for its event. OBS sends it about
// 315 ms after a switch with the default 300 ms fade; 3 s also covers a
// slow fade or a stinger. An event later than that finds the scene already
// the program, so it places nothing.
var expectFor = 3 * time.Second

// dropExpired forgets the switches whose events never came (OBS skipped
// it, or a transition far longer than expectFor), so the watch's answers
// and liveAgain count again. The caller holds liveMu.
func (s *Server) dropExpired() {
	now := time.Now()
	s.expect = slices.DeleteFunc(s.expect, func(e pending) bool { return now.After(e.until) })
}

// liveAgain works obs.live_camera out again from the program scene, for
// settings that changed with no scene event (a camera removed, reordered
// or given another scene).
func (s *Server) liveAgain() {
	o := s.Store.Settings().OBS
	s.liveMu.Lock()
	defer s.liveMu.Unlock()
	s.dropExpired()
	if s.program != "" && len(s.expect) == 0 {
		n := liveIndex(o, s.program)
		s.State.SetLiveCamera(n, cleanCamera(o, n))
	}
}

// switchTo puts camera cam, number n, where the screen needs it (in the
// window or at full screen, at once) and switches OBS to its scene, with no
// squeeze in between. A failure to place comes back as warning and does not
// stop the switch. The inset follows once the switch is made. The caller
// holds switchMu.
func (s *Server) switchTo(n int, cam store.Camera) (warning string, err error) {
	hid := n == s.inset && s.insetOn != nil
	if hid {
		s.applyInset(0, false) // a camera never shows itself
	}
	defer func() {
		switch {
		case err == nil:
			s.applyInset(n, false)
		case hid:
			s.applyInset(s.State.Snapshot().OBS.LiveCamera, true)
		}
	}()
	cfg := obsConfig(s.Store.Settings().OBS)
	s.liveMu.Lock()
	onAir := s.program == cam.Scene
	s.liveMu.Unlock()
	do := func() error {
		s.liveMu.Lock()
		s.expect = append(s.expect, pending{cam.Scene, time.Now().Add(expectFor)})
		s.liveMu.Unlock()
		err := s.OBS.SetScene(cfg, cam.Scene)
		s.liveMu.Lock()
		defer s.liveMu.Unlock()
		k := len(s.expect) - 1
		if k < 0 || s.expect[k].scene != cam.Scene {
			k = -1 // the event came already, or the entry expired
		}
		if err != nil {
			if k >= 0 {
				s.expect = s.expect[:k] // no event comes for a refused switch
			}
			return err
		}
		if k >= 0 {
			s.expect[k].until = time.Now().Add(expectFor) // the transition starts now
		}
		s.program, s.onAir = cam.Scene, cam.Scene
		s.State.SetLiveCamera(n, cam.Clean)
		return nil
	}
	// The camera on air is already in place, maybe half way through a squeeze.
	if s.camErr != nil || onAir {
		return "", do()
	}
	placed, err := s.Camera.Place(cam.Scene, cam.Source, do)
	if placed != nil {
		warning = placed.Error()
	}
	return warning, err
}

type watchFunc func(cfg obsws.Config, stop <-chan struct{}, scene func(name string, event bool), stream func(state string)) error

// The scene watch's timing; tests shorten them.
var (
	scenesPoll   = 5 * time.Second  // how often the settings are read again
	scenesWait   = time.Second      // the first wait after a lost watch
	scenesMax    = 10 * time.Second // the longest wait
	scenesSteady = time.Minute      // a watch that lasted this long starts the waits again
)

// RunScenes keeps a watch on OBS's program scene while OBS control is on,
// so obs.live_camera follows a switch made in OBS too. It never returns.
func (s *Server) RunScenes() {
	wait := scenesWait
	for {
		var pause time.Duration
		pause, wait = s.scenesOnce(wait)
		time.Sleep(pause)
	}
}

// scenesOnce runs one watch, or none while OBS control is off, and returns
// the pause before the next and the wait after the next failure.
func (s *Server) scenesOnce(wait time.Duration) (pause, next time.Duration) {
	o := s.Store.Settings().OBS
	if !o.Enabled {
		s.State.SetLiveCamera(0, false)
		return scenesPoll, wait
	}
	cfg := obsConfig(o)
	stop, done := make(chan struct{}), make(chan struct{})
	tick := time.NewTicker(scenesPoll)
	go func() {
		defer tick.Stop()
		for {
			select {
			case <-done:
				return
			case <-tick.C:
				if o := s.Store.Settings().OBS; !o.Enabled || obsConfig(o) != cfg {
					close(stop)
					return
				}
				s.liveAgain()
			}
		}
	}()
	start, seen := time.Now(), false
	err := s.watch(cfg, stop, func(name string, event bool) { seen = true; s.sceneSeen(name, event) }, s.streamEvent)
	close(done)
	s.liveMu.Lock()
	s.program, s.expect = "", nil
	s.State.SetLiveCamera(0, false)
	s.liveMu.Unlock()
	if err == nil {
		return 0, wait // the settings changed
	}
	if seen {
		s.Log(i18n.T("log.obs.cenas_perdi", "err", err))
	}
	if time.Since(start) > scenesSteady {
		wait = scenesWait
	}
	return wait, min(2*wait, scenesMax)
}

func (s *Server) cameraRoutes() {
	s.mux.HandleFunc("POST /api/obs/inset", s.insetRoute)
	s.mux.HandleFunc("GET /api/obs/sources", func(w http.ResponseWriter, r *http.Request) {
		scene, list, auto, err := s.Camera.Sources()
		if err != nil {
			fail(w, http.StatusBadGateway, err.Error())
			return
		}
		reply(w, map[string]any{"scene": scene, "sources": list, "auto": auto})
	})
	s.mux.HandleFunc("POST /api/obs/camera/fit", func(w http.ResponseWriter, r *http.Request) {
		if s.camErr != nil {
			fail(w, http.StatusInternalServerError, s.camErr.Error())
			return
		}
		rep, err := s.Camera.FitNow()
		if err != nil {
			fail(w, http.StatusBadGateway, err.Error())
			return
		}
		res := map[string]any{"ok": true, "fit": rep, "warning": ""}
		if rep.CanvasWidth != 1920 || rep.CanvasHeight != 1080 {
			res["warning"] = i18n.T("api.camara.resolucao_base", "resolucao", fmt.Sprintf("%.0fx%.0f", rep.CanvasWidth, rep.CanvasHeight))
		}
		reply(w, res)
	})
	s.mux.HandleFunc("POST /api/obs/camera/live", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Index int `json:"index"`
		}
		if !decode(w, r, &req) {
			return
		}
		o := s.Store.Settings().OBS
		if !o.Enabled {
			fail(w, http.StatusConflict, i18n.T("api.camara.obs_desligado"))
			return
		}
		cams := o.CameraList()
		if req.Index < 1 || req.Index > len(cams) {
			fail(w, http.StatusBadRequest, i18n.T("api.camara.nao_existe", "n", req.Index))
			return
		}
		if cams[req.Index-1].Scene == "" {
			fail(w, http.StatusConflict, i18n.T("api.camara.sem_cena", "n", req.Index))
			return
		}
		if s.State.Snapshot().Screen.Current == "desconto" {
			// The old mode's time-out scene is on program; a switch would leave it.
			legacy, err := s.Camera.Legacy()
			if err != nil {
				fail(w, http.StatusBadGateway, err.Error())
				return
			}
			if legacy {
				fail(w, http.StatusConflict, i18n.T("api.camara.modo_antigo"))
				return
			}
		}
		s.switchMu.Lock()
		defer s.switchMu.Unlock()
		warning, err := s.switchTo(req.Index, cams[req.Index-1])
		if err != nil {
			fail(w, http.StatusBadGateway, err.Error())
			return
		}
		s.liveMu.Lock()
		s.returnTo = 0 // the volunteer's pick stays after the time-out
		s.liveMu.Unlock()
		reply(w, map[string]any{"ok": true, "live_camera": req.Index, "warning": warning})
	})
}
