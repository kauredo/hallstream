# Plan 024: The first-run screens lose what the last design review still saw

> Executor: build on `feat/first-run` (#107). Read `CLAUDE.md` first. Drift check: `git diff --stat feat/first-run..HEAD -- web/painel web/i18n internal/web`. The repo is PUBLIC.

## Status
P2 · Effort S-M · Risk LOW · Depends on: #107 · Branch `fix/first-run-polish` · UI yes, no schema, no migration

## Why
The last design review of #107 scored the first-run screens 6.5/10, target 8. Its "Known limits" lists what is left. This plan takes the items that are visible on screen. No score is promised: the last three rounds of fixes moved it from 6 to 6.5.

## Changes (all in `web/painel/` unless said)
1. **After "Criar", opponent next, one save above it.** `painel.js` `renderJogo` (~l.499): when `made` (S.made matches the group), emit `fixturesCard(g)` after the opponent card, and in `fixturesCard` (~l.579) do not add `open` to the "add a game" `<details>` while `S.made.id === g.id`. Today the calendar card sits between team and opponent with its own filled "Guardar o jogo" above "Guardar jogo". `loadFixtures(gid, true)` replaces `#jFixtures` in place, so the position holds.
2. **Phone: "Outra cor" no longer cut by the save bar.** `painel.css` `@media (max-width: 600px)` (~l.911-960): put the crest tile and its upload button side by side (tile 72px) inside `.opp`, so name, short name and both swatch rows fit above `.savebar` at 390x844 right after Create. Do not remove the sticky bar. `.club .crest-tile` shares the class: scope the rule to `.opp`.
3. **FPB import error said once.** `refreshInicio` (~l.3550): leave the `.wz-why` paragraph empty when `w.id === 'clube'` and `st.why` equals the text already in `#wzSaveMsg`. The head keeps "Com problema". On a later visit `#wzSaveMsg` is empty, so the head says it. `fetchClub` (~l.3861) must call `refreshInicio()` after writing the message.
4. **Phone: step marks stop looking like seven empty input boxes.** `painel.css` `.wz-steps` at <=600px: no box, a 3px bottom rule per step (solid = done, dashed = to do, red = problem, filled block = open), 44px target kept, `.mk` symbols kept. Desktop unchanged. The open step's name is already the `h2` below.
5. **Restart says where to come back.** Change the closing lines `painel.marcar.reinicie` and `painel.definicoes.reinicie` (and `painel.marcar.guardado` if it ends the same sentence) to name the place: en "Then open Scoring here: the QR code is there." / "Then open Settings here: the address is there." All 11 `web/i18n/*.json`, pt source (European), en British. First check what the reopened window shows (`painel.js` ~l.4169 restores `painel.tab`): if it already lands on the same tab, write the sentence to match what happens.
6. **Banner links OBS and DroidCam.** `painel.ecras.setup_dica`: wrap "OBS" and "DroidCam" in `<a href="https://obsproject.com" target="_blank" rel="noopener">` and the DroidCam download page (verify the URL on the official site first), switch the span in `index.html` (`#setupAsk`) to `data-i18n-html`. All 11 catalogs; the i18n test checks tags match. Check that the Mac and Windows windows send external links to the browser (plans 017/018 say so).
7. **Reload with an unsaved wizard step warns.** `setupEvents`: `window.addEventListener('beforeunload', function (e) { if (S.tab === 'inicio' && !S.wzSaving && wzDirty()) { e.preventDefault(); e.returnValue = ''; } });`. The language-change reload runs with `S.wzSaving` true; confirm with the test. This covers a browser tab only; the native Mac window (`internal/desktop/window_darwin.m` `windowShouldClose`) does not ask. Say so in the PR.
8. `README.md` lines 10-11: the Daktronics/Bodet bullet is there twice. Delete one.
9. `docs/CONTRACT.md` "Setup wizard" paragraph: reload warning, card order after Create, links in the banner.

## Do not touch
Overlay, Go server code, save logic in `wzSave`, the sticky bar's behaviour, the two-starting-points layout (open question 1).

## Tests (Chrome, `internal/web/panel_first_run_test.go`)
- After Create: `#jName` comes before `#jFixtures` in the DOM and `#jFixtures details.fx-add` is not open. Catches the calendar returning above the opponent.
- At 390x844 after Create: bottom of `.colorbtn` <= top of `.savebar`. Catches the cut button.
- FPB mock failure: the error text appears exactly once in `#tab-inicio`; after leaving and returning to the step, still once.
- Dirty step: dispatch a cancelable `beforeunload`, expect `defaultPrevented`; clean step, not prevented.
`TestPanelWizardNextSaves`/`LeaveSaves` must stay green.

## Gate
`gofmt -l cmd internal`, `go vet ./...`, `GOOS=windows go vet ./...`, `go test ./...`, `GOOS=windows GOARCH=386 go build ./...`, `CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -o /dev/null ./cmd/hallstream`.

## Run and prove it
`go build -o <scratch>/hallstream ./cmd/hallstream`, run it from an empty scratch folder with `-nobrowser` (panel `http://127.0.0.1:8765/painel`; no account). Real app: fresh screen, Create "Seniores", Start, reload with a changed club name (expect the browser prompt). Mock for FPB and phone states: `/painel?mock=1&grupos=0&lan=&input=&fpb=&pc=1` (values listed in `docs/CONTRACT.md`).
**Never capture the real QR or restart-done screens: they print the computer's network address. Use the mock for those.**

## Screenshots (1440 and 390, pt and el)
Game after Create; wizard Language step (phone marks); Club step with a failed import (mock); restart steps; first screen with banner links. Then one outside design review of them; report the score as it comes.

## Extremes
Greek banner with links at 390; 60-char unbroken age group name after Create; crest uploaded (tile with image and "Remove") side by side at 320 and 390; steps in each of the five states.

## One-way doors
None. Revert the PR.

## Open questions (recommended)
1. A fresh install shows two starting points (banner and "name the team"). Keep both (#107 already made only "Começar" filled), or hide the team form until the banner is dismissed? Recommended: keep; the form is the fastest way to a first game.
2. "Next" lets you pass an undone restart. Leave it: blocking would trap a volunteer mid-setup.

## STOP if
Change 2 cannot fit at 390x844 without hiding a field: report instead of shrinking type.

## Size
~6 files plus 11 catalogs, ~120 lines.

## Done when
The four new tests pass, the gate is green and the screenshots show one save button above the fold after Create and no cut button.
