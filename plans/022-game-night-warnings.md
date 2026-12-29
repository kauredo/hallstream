# Plan 022: The panel says so when something on air is broken

> Executor: follow in order, run each check. On a STOP condition, stop and report. Read `CLAUDE.md`, `docs/CONTRACT.md` and `CONTRIBUTING.md` first.
> Drift check: `git diff --stat 68d5048..HEAD -- internal/ble internal/state internal/web web docs`. On a change, compare the excerpts below with the live code.

## Status
P1 · Effort M · Risk MED · Depends on: none · Category: bug · Planned at `68d5048`, 2026-12-27 · Branch `feat/game-night-warnings`

## Why
A volunteer with nobody technical beside them must be told what is wrong before and during a game. Today:
1. The Stream Box can connect and send nothing, and Hallstream shows "Box Connected" and "Ready to stream". This happened at a real game on 11 December with the club's older tool on the same box. That tool now detects it. Hallstream does not.
2. Hallstream's copy says the box accepts one connection. The finding there was different: the box accepts several and sends the score to only one.
3. `readiness()` excuses a disconnected box in demo mode (`web/painel/painel.js:1307`, `!box.connected && !s.demo`) and says nothing about demo. The setup rehearsal tells the volunteer to turn demo on (`painel.ensaio.demo`). They can go live on public YouTube with invented scores.
4. A camera with no picture is not in the "Before you start" list.
5. While live, the list is empty by construction (`painel.js:1267`, `var missing = live || !st ? [] : readiness(...)`).
6. If OBS closes or gives up reconnecting mid-game, "On air" vanishes. With OBS gone the bar says "No connection to OBS" and offers no button.

## Changes

### A. Silent box (in the reader, not the state machine)
- `internal/state/state.go`: add `Silent bool \`json:"silent"\`` to `Scan` (struct near line 26; `SetScan` at 713 compares the struct, so it must stay comparable).
- `internal/ble/reader.go`: const `silentAfter = 10 * time.Second`. `onFrame` (529) records `r.rawAt = r.Now()` and a count under `r.mu`. `follow` (543) already ticks every 2 s: when `now - max(connectedAt, rawAt) >= silentAfter`, `setScan(s.Silent = true)` and log once; on new data clear it and log once. `drop()` clears it. Do not call `setScan` on every frame. Note that `link.Listen` delivers one read right after subscribing, before `follow`.
- Also log the first 20 messages after each connect as hex, decodable or not (today `raw.log` gets only decoded frames). This is how a failed first game gets diagnosed. The older tool already does this; port the idea, not its state-machine code.
- Demo and `-replay` have no reader (`cmd/hallstream/main.go:245`), so they never report silent.

### B. Panel (`web/painel/painel.js`)
`silent = box.scan.silent && input is console && !demo`.
- `renderChips` (1203): wait dot, "Box · connected, no data".
- `renderCaixaStatus` (1639): title "Connected to the box, but the box isn't sending the score." plus the hint "Close the SL Live Stream app on phones and tablets, or turn their Bluetooth off, then unplug the box and plug it back in."
- Wizard: `wzStatus('entrada')` (3215 area) returns `bad` with the same title; the box item in `renderWzBody` (3378) shows the hint.
- `readiness` (1305): add the silent line (tab `caixa`); add, when `s.demo`, "Demo mode is on. The score on air is invented." (tab `definicoes`); add one line per camera in `(S.status.obs.cameras)` with state `no_image` or `frozen`, only when OBS is connected: "Camera {n}: no picture" / "picture frozen" (tab `ecras`, no link needed).
- While live (`renderStream`, 1267): show the box lines (disconnected, silent, cable, scorer phone), demo and camera lines under a heading "Check:" (new key) instead of "Before you start:". Leave out "choose today's game" and OBS checks. When the box is disconnected or silent while live, add to the line that a phone can take over from Scoring.
- Buttons stay enabled. The contract says the list advises and does not block.

### C. Stream that stopped by itself
- `internal/web/obs.go`: `setStream` (249) sets `s.dropped = true` when the previous status was active and the new one is nil or inactive, unless the panel asked for the stop (set a flag in the `/api/obs/stream/stop` handler at 144 before `streamCall`; clear it if StopStream fails). A new active status clears both. `streamState` (241) adds `"dropped"`. Guard the fields with `obsMu`.
- Panel: when `dropped` and not live, the stream bar title is "The stream stopped" with the line "Press Start stream to go back on air." and `#liveAir` stays visible on every tab reading "Stream stopped".
- With OBS unreachable (`!st`, 1280 area) and `obsOn()`, render the existing Repair button (`data-act="obs-repair"`, which runs Set up OBS and starts OBS again, `obs.go` `reachOBS`). Change `painel.stream.sem_obs_dica` to "If OBS closed, click Repair and Hallstream opens it again."
- When `st.reconnecting`: title "Reconnecting…" (today it says "Reconnecting to YouTube…" even for RTMP) and line "The stream can't reach the server. Check the hall's internet."
- Do not change when `ytEnd` runs. Ending the broadcast on a drop is documented behaviour.

### D. Copy
- "one connection" wording, in all 11 catalogs `web/i18n/*.json`: `ble.nao_encontro_guardada`, `ble.nao_liguei_caixa`, `painel.ajuda.dia.1`, `painel.caixa.feche_app`, and `LEIA-ME.txt`/`READ-ME.txt` (around lines 93-94, and add the "connected, no data" case to "IF THE PROGRAM CAN'T FIND THE BOX"). New sense: "The box only sends the score to one connection, and the app keeps it. Close it, or turn that device's Bluetooth off, and restart the box." European Portuguese source can be taken from marcador's `26e2735`.
- `painel.ensaio.demo`: add "Turn it off again when you finish."
- New keys go in all 11 catalogs, sorted, same placeholders (pt first, en British, the other nine machine-translated from en).

### E. `docs/CONTRACT.md`
Document `box.scan.silent`, `dropped`, the new readiness lines and that the list now shows while live. Mock states.

### F. `web/painel/mock.js`
Add `?box=mudo` (connected, `scan.silent: true`), `?obs=dropped` (connected, inactive, `dropped: true`), `?obs=reconnect`, `?demo=1` (`db.demo = true`). `?health=noimage|frozen` and `?obs=live|off` already exist.

## Do not touch
`internal/ble/decode.go`, the overlay, YouTube lifecycle, `dados/`, `dist/`.

## Tests
- `internal/ble/reader_test.go` (use `fakeRadio`/`fakeLink`, a fake `Now`): silent after 10 s with only the first read; clears on a frame; cleared on disconnect. Catches: the 11 December failure going unreported.
- `internal/web/obs_test.go` (use `fakeOBS`): active then inactive without stop → `dropped`; active then stop from the API → not dropped; new start clears it. Catches: a silent drop, or a false alarm after a normal end.
- One Chrome panel test (pattern `panel_sport_test.go`): `?mock=1&obs=ready&demo=1#ecras` lists the demo line; `?mock=1&obs=live&box=mudo#ecras` shows the silent line while live. Catches: the list staying empty while live.

## Gate
`go vet ./...` · `GOOS=windows go vet ./...` · `go test ./...` (Chrome tests included, takes minutes) · `GOOS=windows GOARCH=386 go build ./...` · `CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -o /dev/null ./cmd/hallstream`. All exit 0.

## Run and prove it (no hardware)
1. `lsof -nP -iTCP:8765-8775 -sTCP:LISTEN` must be empty. A second copy hands over to the first and exits, and a busy 8765 raises a dialog.
2. `go build -o <your scratch folder>/run/hallstream ./cmd/hallstream` then run `<...>/run/hallstream -demo -nobrowser` in the background. Data goes to `<...>/run/dados`, clean, no saved OBS or YouTube logins. Stop it with `kill`.
3. Never press "Set up OBS" or "Repair" on this real binary: OBS is installed on this laptop and Hallstream would edit the laptop's scenes and start it. All OBS states come from the mock.
4. Do not run without `-demo`/`-replay`: it opens Bluetooth and macOS asks for permission.
5. Fake scoreboard: `-demo` (invented game) or `-replay internal/ble/testdata/basketball-synthetic.capture` (recorded frames through the console source). No fake RTMP target is needed: nothing here drives a real OBS.
6. Mock URLs (served by the running binary), expected result on each:
   - `/painel?mock=1&obs=ready&box=mudo#ecras`: silent line, no green "Ready to stream".
   - `/painel?mock=1&box=mudo#caixa`: title and hint.
   - `/painel?mock=1&obs=ready&demo=1#ecras`: demo line.
   - `/painel?mock=1&obs=ready&cams=3&health=mixed#ecras`: two camera lines.
   - `/painel?mock=1&obs=live&box=mudo#ecras`: "On air" plus "Check:".
   - `/painel?mock=1&obs=dropped#ecras` and `#jogo`: stopped title, top-bar tag on both.
   - `/painel?mock=1&obs=off#ecras`: Repair button.
   - `/painel?mock=1&obs=reconnect#ecras`.
English: `curl` GET `/api/settings`, set `"lang":"en"`, PUT it back with `Content-Type: application/json`, reload.

## Screenshots
Each mock URL above at 1440 and 390 wide, in Portuguese (primary users); silent and demo ones also in English; the silent stream bar once in Greek (longest strings) to check overflow.

## Extremes
Camera labels empty and 24 characters; four cameras all failing (the list stays readable at 390); silent plus demo (demo wins, no silent line); input `manual` or `serial` with a silent box (no silent line); box disconnected right after silent.

## One-way doors
None. No stored data changes. Rollback: revert the PR.

## Open questions (recommended answers)
- Should the silent box block Start? No, keep advising.
- 10 s threshold? Yes, what the older tool ships.

## STOP if
`follow` no longer ticks, or `setStream` is no longer the single place stream status is stored.

## Size
About 12 files plus 11 catalogs, ~350 lines including tests. UI yes, no schema or migration.

## Done when
A connected box that sends nothing, demo mode, a dead camera and a stream that stopped are each shown on the panel, and the gate passes.
