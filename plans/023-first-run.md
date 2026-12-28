# Plan 023: A new install reaches a first game without a dead end

> Executor: follow in order, run each check. On a STOP condition, stop and report. Read `CLAUDE.md`, `docs/CONTRACT.md` and `CONTRIBUTING.md` first.
> Drift check: `git diff --stat 68d5048..HEAD -- internal/web cmd web docs`.

## Status
P1 · Effort M · Risk LOW · Depends on: none (touches `painel.js` and the catalogs like plan 022: build after it, or rebase) · Planned at `68d5048`, 2026-12-27 · Branch `feat/first-run`

## Why
Five dead ends between installing and the first game:
1. The panel opens on the Game tab (`painel.js`, `boot`: `localStorage 'painel.tab' || 'jogo'`). The "First-time setup is missing / Start" banner is inside the Screens tab (`web/painel/index.html:68`, `#setupAsk` within `#tab-ecras`). A new user never sees it.
2. A fresh install has no age groups, so the Game tab is one sentence, "There are no age groups yet. Create one on the Squad tab." (`painel.js:447-449`). No opponent can be typed. The wizard never asks for one.
3. The wizard's Club step says Hallstream creates the age groups "by itself the first time it opens" (`painel.wz.escaloes_sozinho`). It does that only when `settings.club_search` is set (`internal/web/club.go:157`), which the wizard never asks; the field exists only in Settings (`painel.js:2480`). Portugal + basketball is the default, so this is the main audience.
4. Turning on phone access shows the QR code at once (`internal/web/server.go` status: `lan_url` from the setting), but the server only listens on the network after a restart (`cmd/hallstream/main.go:332`, `web.Listen(set.PhoneAccess)`). The phone scans and gets "cannot connect". Phone scoring is the only route for halls without a supported console.
5. Help says the setup has "five steps: club and box, OBS, YouTube, YouTube channel and a rehearsal" (`painel.ajuda.inicio.texto`). There are seven (`painel.js:3157`).

## Changes
1. `web/painel/index.html`: move `#setupAsk` out of `#tab-ecras` to the top of `<main>`, before `#checkAsk`. `renderSetupAsk` (`painel.js:3183`): also hide when `S.tab === 'inicio'`, and call it from `showTab`. Keep the condition `f.pc && !f.done && !f.later`. Change `painel.ecras.setup_dica` so it lists the seven steps (it says seven and lists six). Do not auto-open the wizard.
2. Game tab empty state (`painel.js:447`): keep a sentence and add a form, one field (placeholder from `painel.plantel.novo_escalao_ex`) and a primary "Create" button, `POST /api/groups {name}`, then `loadGroups()`, set `S.draft.group_id` to the new id, `renderJogo()`, focus the opponent name. Same pattern as `#pNewGroup` in `renderPlantel` (`painel.js:1740`). Copy: "Name the team that is playing, for example Seniors. You can add its players later on the Squad tab." Do the server-side nothing: `addGroup` (`internal/web/groups.go:32`) already validates.
3. Wizard Club step (`painel.js:3337`): when `fpbOffered()`, add the field "Club name on the FPB" (reuse `painel.clube.nome_fpb`, `painel.clube.nome_fpb_ex`, value `set.club_search`). `wzSave` (3482) sends `club_search` trimmed; after the PUT, when it is non-empty and `!S.groups.length`, call `api('POST','/api/club/setup')` without waiting, then `loadStatus()` so `clubProgress` shows (same as `painel.js:1931-1933`), and `loadGroups()` when it resolves; show its error in `#wzSaveMsg` or the step status. It must not block "Next". Replace `painel.wz.escaloes_sozinho` with "Type the club's name as the FPB writes it and save: Hallstream creates the age groups and fetches the players. It needs internet."
4. Phone access that says the truth:
   - `internal/web/server.go`: add field `LAN bool` (the server is listening on the network). `cmd/hallstream/main.go` sets `srv.LAN = set.PhoneAccess` next to `srv.Port = port` (336).
   - status returns `lan_url` only when the setting is on and `s.LAN`; add `"lan_restart": setting on && !s.LAN`.
   - Panel: in `renderCaixaInput` (1534) and the phone card in Settings (2388), when `lan_restart`, show "Close Hallstream from its icon and open it again. The QR code appears then." (on a Mac ⌘Q; "from its icon" covers both) in place of the QR or address.
   - In `renderCaixaInput` with input `manual` and phone access off, add a button "Turn on phone access" (PC only, `!S.setup || S.setup.pc !== false`) that PUTs `phone_access: true` and, if `pin` is empty, four random digits from `crypto.getRandomValues`, then shows the PIN and the restart sentence. The wizard's Scoring step with `manual` shows the same button (today it only links to Scoring, 3376).
5. Copy: `painel.ajuda.inicio.texto` lists the seven steps (language, club, scoring, OBS, where the stream goes, YouTube channel, rehearsal). Check `LEIA-ME.txt`/`READ-ME.txt` "FIRST TIME" still matches, and mention the FPB name field there.
6. All new or changed strings in all 11 `web/i18n/*.json`. `web/painel/mock.js`: `?grupos=0` (empty `db.groups`, `db.game.group_id: ''`, `club_search: ''`), `?lan=restart`, `?input=manual`.
7. `docs/CONTRACT.md`: banner on every tab, Game empty state, wizard FPB field, `lan_url`/`lan_restart`.

## Do not touch
`FirstRun`/`SetupClub` behaviour, `web.Listen`, the Host/Origin/PIN checks, `dados/`, `dist/`. No live rebinding and no auto-restart.

## Tests
- `internal/web/server_test.go`: phone_access on with `LAN=false` → `lan_url` "" and `lan_restart` true; `LAN=true` → address. Catches: a QR code that leads nowhere. Fix any existing test that expects `lan_url`.
- Chrome panel test: `?mock=1&grupos=0` shows the setup banner on the Game tab and the create form; submitting yields the game fields. Catches: the two dead ends.

## Gate
`go vet ./...` · `GOOS=windows go vet ./...` · `go test ./...` · `GOOS=windows GOARCH=386 go build ./...` · `CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -o /dev/null ./cmd/hallstream`.

## Run and prove it
1. `lsof -nP -iTCP:8765-8775 -sTCP:LISTEN` empty.
2. `go build -o <scratch>/run/hallstream ./cmd/hallstream`; delete `<scratch>/run/dados` for a true first run; `<scratch>/run/hallstream -demo -nobrowser` in the background. No accounts or seed data exist; a fresh `dados/` is the first-run state.
3. Never press "Set up OBS"/"Repair" on the real binary (it edits the owner's installed OBS). Do not run without `-demo` (Bluetooth prompt).
4. `http://127.0.0.1:8765/painel`: banner on the Game tab → create "Seniores" → opponent fields appear → Save → name shows in the top bar. Start → wizard → Club step shows the FPB field (leave empty, so no calls about real clubs) → Scoring: pick the phone → "Turn on phone access" → PIN and restart sentence, no QR. Kill and start again → QR and address; `curl -I http://<LAN ip>:8765/marcar` answers 200. Turn phone access off again when done (macOS may show a firewall prompt while it is on).
5. FPB import: prove with the mock (`?mock=1&setup=new&grupos=0&act=wz&n=1#inicio`) and a Go test if you change server code for it. Do not query the live FPB with a real club's name.

## Screenshots (1440 and 390, Portuguese; banner and empty state also English)
Game tab first run; after creating the group; wizard Club step; Scoring with "Turn on phone access"; restart sentence; Help "First time". 

## Extremes
Group name empty (button does nothing, server message shown), 60 characters, Greek; two banners at once (update ask and shortcut ask) at 390 wide; a phone on the panel (`pc` false): no banner, no access button; FPB offline during the wizard save; non-Portuguese club: no FPB field.

## One-way doors
Creates an age group (deletable on the Squad tab). Turning phone access on opens the panel to the hall network after restart, behind the PIN; it needs an explicit click. Rollback: revert the PR, or untick the setting.

## Open questions (recommended)
- Auto-open the wizard on first run? No, the banner on every tab is enough and has "Not now".
- Create a default age group automatically? No: it would stop `FirstRun` from importing the FPB teams (`club.go:162-166`).

## STOP if
Moving `#setupAsk` breaks its CSS or more than the listed tests.

## Size
~8 files plus 11 catalogs, ~200 lines. UI yes, no schema.

## Done when
From an empty `dados/`, a volunteer can see the setup, name a team, type an opponent and get a working phone QR code without being told where to look.

## Index row
Copy to `plans/023-first-run.md`; add `| 023 | A new install reaches a first game without a dead end | P1 | M | none | IN PROGRESS |`.
