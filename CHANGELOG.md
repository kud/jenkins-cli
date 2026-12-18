# Changelog

All notable changes to this project are documented here.

---

## 2.10.0 — 2026-12-18

### Highlights

- **`jenkins list <job>` can filter builds by parameter**, with a repeatable `--param KEY=VALUE`, such as `--param BRANCH=main`. It checks the last 50 builds, and `--param` on a folder or a malformed `KEY=VALUE` is a clear error. ([cbc5b6c](https://github.com/kud/jenkins-cli/commit/cbc5b6c59f3d5e613cf143770eda49eaf52529d7))

## 2.9.1 — 2026-12-17

### Fixes

- **`jenkins why` finds errors that carry their own name**, such as `AssertionError:` and `TypeError:`. It used to print the last 80 lines of the log instead. In `--json`, only the content of `errorLines` can differ. ([87fed2b](https://github.com/kud/jenkins-cli/commit/87fed2b9a8346edeb261f42b25cfa5bdc20069cb))
- A web page in place of a Jenkins answer, from a proxy for example, is now an error instead of an empty answer. ([87fed2b](https://github.com/kud/jenkins-cli/commit/87fed2b9a8346edeb261f42b25cfa5bdc20069cb))

## 2.9.0 — 2026-12-17

### Behaviour changes

The text printed by `status`, `list`, `why` and `test-report` is new, piped too. Scripts that read it should use `--json`, whose shapes are unchanged.

- **Piped `status`** is now a heading, then one fact per line (`Param    BRANCH=main`). It was `#951 FAILURE duration=2422000`. ([72629c2](https://github.com/kud/jenkins-cli/commit/72629c2700be43351a59a4c35fde36c4a1eab8ef))
- **Piped `list <job>`** prints `failed  #951  40m 22s  2026-12-16T14:02:10Z` for each build, in place of the same old line. ([d3b2e65](https://github.com/kud/jenkins-cli/commit/d3b2e65c97698d7825feb9571ab644ed428a5120))
- **Piped `list <folder>`** still has the full path first, then tabs, but the state is now a plain word: `failed`, not `FAILURE`. A folder reads `folder`. ([d3b2e65](https://github.com/kud/jenkins-cli/commit/d3b2e65c97698d7825feb9571ab644ed428a5120))
- **Piped `why`** prints `failed   E2E Tests` where it had `stage E2E Tests  FAILED`. ([c4d60bd](https://github.com/kud/jenkins-cli/commit/c4d60bdad83a60c26ee19c9c3cea23d496dcfc08))
- **Piped `test-report`** no longer prints `# Tests: …` or the suites. ([c230a39](https://github.com/kud/jenkins-cli/commit/c230a39324ddd8bdfc6d02cd0a7911bd40d91e79))

Piped `list` without a job, and `list --all`, still print names only.

### Highlights

- **`jenkins status` shows when a build started, what started it and its parameters.** Passwords only ever show `(hidden)`. A running build shows the time spent next to the usual duration. ([72629c2](https://github.com/kud/jenkins-cli/commit/72629c2700be43351a59a4c35fde36c4a1eab8ef))
- **`jenkins test-report` names every failing test in full**, with the first line of its error. They were only in `--json` before. ([c230a39](https://github.com/kud/jenkins-cli/commit/c230a39324ddd8bdfc6d02cd0a7911bd40d91e79))
- **`jenkins why` opens with where the build failed**, such as `failed at E2E Tests`, and wraps long errors instead of cutting them. ([c4d60bd](https://github.com/kud/jenkins-cli/commit/c4d60bdad83a60c26ee19c9c3cea23d496dcfc08))
- **`jenkins list` prints readable rows**, with a word for every state, the duration and the date. ([d3b2e65](https://github.com/kud/jenkins-cli/commit/d3b2e65c97698d7825feb9571ab644ed428a5120))
- **Aborted builds have their own symbol**, `⊘`, in `stages` too. Someone stopping a build isn't a failure. ([72629c2](https://github.com/kud/jenkins-cli/commit/72629c2700be43351a59a4c35fde36c4a1eab8ef))

### Fixes

- A running build no longer shows a duration of 0. ([72629c2](https://github.com/kud/jenkins-cli/commit/72629c2700be43351a59a4c35fde36c4a1eab8ef))
- A job with no builds, an empty folder and a build without a test report each say so, instead of an error or a blank line. ([72629c2](https://github.com/kud/jenkins-cli/commit/72629c2700be43351a59a4c35fde36c4a1eab8ef), [d3b2e65](https://github.com/kud/jenkins-cli/commit/d3b2e65c97698d7825feb9571ab644ed428a5120), [c230a39](https://github.com/kud/jenkins-cli/commit/c230a39324ddd8bdfc6d02cd0a7911bd40d91e79))

## 2.8.0 — 2026-12-16

### Behaviour changes

Scripts that read plain text should check these. The existing `--json` shapes are unchanged.

- **Piped `logs -f` is now the raw log**, as `logs` already was: no added emoji or rewritten lines, and Jenkins' own colour codes are kept. `--pretty` brings the highlighting back. ([46783aa](https://github.com/kud/jenkins-cli/commit/46783aab91ab5138ff77d4fd47ab897e45627b8a))
- **`config show` masks tokens**, down to their last four characters. ([b073359](https://github.com/kud/jenkins-cli/commit/b0733594ddb11c1dafc42e4c3735d8552a37ed0f))
- **`stages` prints a new layout, piped too.** `--graph` is still accepted but prints the same list. ([a860c5b](https://github.com/kud/jenkins-cli/commit/a860c5b16e61627883ef69720f07f33b6c202a72))
- `list <job>` now fails when none of the job's builds can be read; it used to print nothing. ([@kud/jenkins 2.10.0](https://github.com/kud/jenkins/blob/v2.10.0/CHANGELOG.md))

### Highlights

- **`jenkins stages` tells a stage that failed from one that never ran.** Jenkins marks every stage after a failure as failed too; those now read `not run`. Add `--all` for every skipped stage, `--ids` for stage ids. ([a860c5b](https://github.com/kud/jenkins-cli/commit/a860c5b16e61627883ef69720f07f33b6c202a72))
- **In the explorer, `T` works on jobs with parameters.** It lists every parameter with its default value, and only `y` starts the build, with exactly those values. If it cannot show them all, it sends nothing and gives the command to run instead. ([@kud/jenkins-ink 0.8.0](https://github.com/kud/jenkins-ink/blob/v0.8.0/CHANGELOG.md))
- **`search` and `list --all` name the folders they could not read**, and `list <job>` the builds, on stderr. ([bb97fdb](https://github.com/kud/jenkins-cli/commit/bb97fdb0ff72877df9226c2fb24ceb03efabb851))

### Fixes

- `jenkins open acme/api-gateway/main` opens the right page for a job inside folders, and fails when no browser could be started. ([c36adc6](https://github.com/kud/jenkins-cli/commit/c36adc65d48d2e410fcbc5267f479feb0e4468ef))
- `artifacts -o` no longer saves two files with the same name over each other, and one failed download no longer stops the rest. ([c36adc6](https://github.com/kud/jenkins-cli/commit/c36adc65d48d2e410fcbc5267f479feb0e4468ef))
- `changes` accepts names such as `lastFailedBuild` and refuses an invalid build number; it used to show the latest build for both. ([c36adc6](https://github.com/kud/jenkins-cli/commit/c36adc65d48d2e410fcbc5267f479feb0e4468ef))
- `--json` is no longer ignored by `logs`, `console`, `artifacts`, `trigger`, `build`, `stop` and `queue-cancel`. ([c36adc6](https://github.com/kud/jenkins-cli/commit/c36adc65d48d2e410fcbc5267f479feb0e4468ef))
- `config add-server` works again; it always failed. ([c36adc6](https://github.com/kud/jenkins-cli/commit/c36adc65d48d2e410fcbc5267f479feb0e4468ef))
- Ctrl-C while a command is loading gives the cursor back, and `jenkins console <job> | head` stops quietly. ([b89e205](https://github.com/kud/jenkins-cli/commit/b89e205ff0046190132fb7c701422227c657af0d))
- `logs -f` prints whole lines only, so a line split between two reads no longer comes out broken. ([b89e205](https://github.com/kud/jenkins-cli/commit/b89e205ff0046190132fb7c701422227c657af0d))

---

## 2.7.0 — 2026-12-16

### Important: jobs inside folders

Earlier versions could act on the wrong job. Please update if your jobs live in folders.

- **In the explorer (`jenkins interactive`, `jenkins -i`, `--project`), `T` and `x` could trigger or abort another job with the same short name.** Picking `acme/api-gateway/main` from the list acted on the top-level `main`, and showed its builds, logs, stages and artifacts. ([@kud/jenkins-ink 0.7.0](https://github.com/kud/jenkins-ink/blob/v0.7.0/CHANGELOG.md))
- **A job URL passed to `trigger`, `status`, `logs`, `console`, `artifacts` or `list` kept only its first folder.** `jenkins trigger https://jenkins.example.com/job/acme/job/team/job/api-gateway/` triggered `acme`. ([@kud/jenkins 2.9.0](https://github.com/kud/jenkins/blob/v2.9.0/CHANGELOG.md))
- Not affected: full names typed as `acme/api-gateway/main`, in commands or in `jenkins interactive acme/api-gateway/main`.
- Still open: `jenkins open acme/api-gateway/main` opens a wrong page. It only opens a page; nothing is triggered.

### Highlights

- **The explorer refreshes by itself while the selected build is running**; `t` turns it on or off. ([@kud/jenkins-ink 0.7.0](https://github.com/kud/jenkins-ink/blob/v0.7.0/CHANGELOG.md))

### Fixes

- The explorer no longer freezes on large logs or slow servers, and `q` leaves at once. ([@kud/jenkins-ink 0.7.0](https://github.com/kud/jenkins-ink/blob/v0.7.0/CHANGELOG.md)) ([a3ec53d](https://github.com/kud/jenkins-cli/commit/a3ec53dc005984c29a4f02374c5d942288eb3ff7))
- Wrapped log lines no longer lose characters, and panes say when they are loading. ([@kud/jenkins-ink 0.7.0](https://github.com/kud/jenkins-ink/blob/v0.7.0/CHANGELOG.md))
- `jenkins stages --watch` no longer blinks, stays on its build, and survives failed polls. ([dd18c81](https://github.com/kud/jenkins-cli/commit/dd18c81abd446f9f8cbc151b00b9093953e3ac5e), [af4b48d](https://github.com/kud/jenkins-cli/commit/af4b48d68394264892bdcd09e793393d61940514))
- A trigger or stop that Jenkins answers with its login page now fails instead of claiming success. ([@kud/jenkins 2.9.0](https://github.com/kud/jenkins/blob/v2.9.0/CHANGELOG.md))

### Security

- `jenkins open` no longer goes through a shell, and control sequences in server text are removed before it reaches your terminal. ([e699096](https://github.com/kud/jenkins-cli/commit/e699096c8efeca2fa8c4da3955bb8bc7f75e5778))
- Downloading an artifact can no longer write outside the folder you chose, and `--debug-config` shows only the end of a token. ([e699096](https://github.com/kud/jenkins-cli/commit/e699096c8efeca2fa8c4da3955bb8bc7f75e5778))

<details>
<summary>Internal (11 commits)</summary>

- Moved to Ink 8 and production React, refreshed the README, icon and licence, and kept the tests away from the real browser. ([d92a0d5](https://github.com/kud/jenkins-cli/commit/d92a0d570173c98d45bced064a2b48fdad9f5343), [78ef25f](https://github.com/kud/jenkins-cli/commit/78ef25fad8075484189f47fc291b634d47034ac6), [c687739](https://github.com/kud/jenkins-cli/commit/c687739c914706a134c7f050e936f95ac7826f72), [dc8ffe1](https://github.com/kud/jenkins-cli/commit/dc8ffe1859aec4d9741bb5018863882349a4741b), [38077f1](https://github.com/kud/jenkins-cli/commit/38077f1307357f3b626583ed5bf1deb1d5752247), [2758dc3](https://github.com/kud/jenkins-cli/commit/2758dc367e801012270632e6da8d2602e9fd27bb), [d9fd332](https://github.com/kud/jenkins-cli/commit/d9fd332ab2740da5f0ecd85a1516b7e70365f948), [4eb6d6a](https://github.com/kud/jenkins-cli/commit/4eb6d6a5f7c281d625d6baa6637028ca50150c97), [4f359db](https://github.com/kud/jenkins-cli/commit/4f359db793c85eb632bed5176ebc817fb16d40a5), [eb6b779](https://github.com/kud/jenkins-cli/commit/eb6b779cf7c328f406d231162809e3c2ce864908), [e6de371](https://github.com/kud/jenkins-cli/commit/e6de3711346321b0a4e373014d676f5c2272c682))

</details>

---

## 2.6.2 — 2026-11-09

### Fixes

- `jenkins why` now finds errors that test runners print in colour (a red `Error:`, a `FAIL` banner, `Failed Tests N`) instead of reporting "no error lines found", and shows the step's lines without colour codes. ([de75e46](https://github.com/kud/jenkins-cli/commit/de75e4604579e02372ef7894ae2644cf3d7541a6))

---

## 2.6.1 — 2026-11-09

### Fixes

- `jenkins why` now lists skipped stages under `skipped (earlier failure)` even when Jenkins reports them as FAILED because a wrapper step ran first. ([8dbee74](https://github.com/kud/jenkins-cli/commit/8dbee74a446eeea04f5ff9549ecd60e0470a9359))

---

## 2.6.0 — 2026-11-09

### Highlights

- `jenkins why` is much shorter on a failing build: one real failure went from 83 lines of output to about 15. ([f9beb59](https://github.com/kud/jenkins-cli/commit/f9beb5947df366a54233e446588e917949356b4b))
- When error lines were found, the log tail is hidden ("last lines hidden (--tail to show)") instead of repeating them under upload noise. The new `-t, --tail` shows it anyway. ([f9beb59](https://github.com/kud/jenkins-cli/commit/f9beb5947df366a54233e446588e917949356b4b))
- Stages Jenkins skipped after an earlier failure collapse to one line, such as `skipped (earlier failure): Deploy, Smoke tests`. ([f9beb59](https://github.com/kud/jenkins-cli/commit/f9beb5947df366a54233e446588e917949356b4b))
- An UNSTABLE stage whose only step is an "Error signal" prints as one line with the signal's last log line. ([f9beb59](https://github.com/kud/jenkins-cli/commit/f9beb5947df366a54233e446588e917949356b4b))

---

## 2.5.0 — 2026-11-09

### Highlights

- `jenkins why` prints a `report <url>` line under a failing step whose log names a report (`Report Link: …`). That helps with test runners that only print a summary and a link. ([e5070d4](https://github.com/kud/jenkins-cli/commit/e5070d42f38bef8c78137c584c3e95c96c5c6bee))
- Runner summaries such as "Some tests failed." now count as error lines, so they surface in the scan. ([e5070d4](https://github.com/kud/jenkins-cli/commit/e5070d42f38bef8c78137c584c3e95c96c5c6bee))
- The test count is now labelled `junit`. When JUnit shows 0 failed but stages failed, `why` says "the failing stages above are not in this report". ([e5070d4](https://github.com/kud/jenkins-cli/commit/e5070d42f38bef8c78137c584c3e95c96c5c6bee))
- "no JUnit report for this build" replaces "no test report", so the source is explicit. ([e5070d4](https://github.com/kud/jenkins-cli/commit/e5070d42f38bef8c78137c584c3e95c96c5c6bee))

<details>
<summary>Internal (1 commit)</summary>

- Bumped `@kud/jenkins` to 2.4.0 and updated tests for the renamed labels and report links.

</details>

---

## 2.4.0 — 2026-11-09

### Highlights

- `jenkins why` now scans the whole failing step log and shows the error-looking lines first, each with its position ("line 310 of 1,840") and two lines of context. The real error surfaces even when the log ends in artefact-upload noise. ([6ae6083](https://github.com/kud/jenkins-cli/commit/6ae6083bcd6574b018608254b34ef7ea218a3108))
- The log tail still follows, now labelled "last lines". When the scan finds nothing, `why` says "no error lines found in the step log". ([6ae6083](https://github.com/kud/jenkins-cli/commit/6ae6083bcd6574b018608254b34ef7ea218a3108))
- A build with no test report now prints "no test report for this build" instead of nothing. ([6ae6083](https://github.com/kud/jenkins-cli/commit/6ae6083bcd6574b018608254b34ef7ea218a3108))

---

## 2.3.0 — 2026-11-09

### Highlights

- New `jenkins why <job> [build]` shows each failing stage with the tail of its failing step's log and the first failed tests, instead of a whole console. Take `--json` for scripts, `-n` for tail length (default 80 lines, 16 KB cap). ([f6cbc3f](https://github.com/kud/jenkins-cli/commit/f6cbc3f0a51aeae19d33dd55eab678d30a7a19f8))
- Multibranch branches with a `/` in their name, such as `acme/api-gateway/feature/login`, now resolve. ([f6cbc3f](https://github.com/kud/jenkins-cli/commit/f6cbc3f0a51aeae19d33dd55eab678d30a7a19f8))
- In the interactive UI, `/` now filters the jobs and builds panes live. The old `b`/`B` build-filter keys are gone. ([f6cbc3f](https://github.com/kud/jenkins-cli/commit/f6cbc3f0a51aeae19d33dd55eab678d30a7a19f8))

<details>
<summary>Internal (1 commit)</summary>

- Bumped `@kud/jenkins` to 2.2.0 and `@kud/jenkins-ink` to 0.6.0, and added tests and docs for `why`.

</details>

---

## 2.2.0 — 2026-10-27

### Highlights

- `list` on a folder or multibranch job now shows its child jobs, such as `acme/api-gateway/PR-123`. An empty folder or a never-built job prints nothing and exits 0. ([86617be](https://github.com/kud/jenkins-cli/commit/86617be89140844ea4ce08c32f81afbea04b7583))
- `trigger` and `build` take a repeatable `--param KEY=VALUE` and a `--defaults` flag, and send the request to `buildWithParameters`. ([0fe0181](https://github.com/kud/jenkins-cli/commit/0fe0181d595cfab259dda29b3d1d3d53313746c8))
- On a parameterised job, a missing parameter is refused with each one listed alongside its default, and unknown keys are refused rather than silently ignored. ([0fe0181](https://github.com/kud/jenkins-cli/commit/0fe0181d595cfab259dda29b3d1d3d53313746c8))

---

## 2.1.0 — 2026-09-14

### Highlights

- **One navigation contract.** `q` quits from anywhere except while typing in a search or number mode; `esc` closes the overlay, confirm or text mode on top and nothing more. Built on `@kud/ink-ui` 0.27's `useAppKeys` and `@kud/jenkins-ink` 0.5, whose body no longer binds `q` itself. ([874ef8f](https://github.com/kud/jenkins-cli/commit/874ef8f881cf6f764ceedc1677054bee7aa3faa2))

---

## 1.3.0 — 2026-07-08

### Highlights

- Running bare `jenkins` with no subcommand now drops you straight into the interactive TUI, as long as stdout is a real terminal and a server is fully configured (URL, user, and token all resolved) — no more typing `jenkins -i` out of habit. Pipes, CI, and first-run/unconfigured setups are unaffected and still fall back to `--help`, so nothing pipes-and-scripts-safe changes underfoot. ([8232af0](https://github.com/kud/jenkins-cli/commit/8232af046bd0d0e8e49d93c1c1166e09dafc32b2))

> **Note:** this feature first shipped as `1.2.1`, which under-classified a new default behaviour as a patch. `1.3.0` re-releases it under the correct minor bump; `1.2.1` is superseded.

## 1.2.0 — 2026-07-07

### Highlights

- Interactive mode gains a three-level drill-down overlay — press `p` (or use the actions menu) to step from stage to step to log for any build without leaving the explorer. The standalone `ui <job>` command is gone; `interactive [job]` now takes an optional job argument to jump straight into single-job view. ([4c232d4](https://github.com/kud/jenkins-cli/commit/4c232d48ca324bc5f0f001310551d61748f5c327))
- The job list now shows a coloured dot per job reflecting its last build's health at a glance, and every scrollable list highlights its selection with a `❯` caret instead of reverse-video, for a cleaner, more legible look. ([4c232d4](https://github.com/kud/jenkins-cli/commit/4c232d48ca324bc5f0f001310551d61748f5c327))

## 1.1.1 — 2026-07-06

### Highlights

- `stages --watch` (or `-w`) turns the pipeline graph into a live view: it repaints in place every ~2.5s, animates a spinner on whichever stage is currently running, and exits automatically the moment the build finishes — no more re-running `stages` to check progress. It implies `--graph`, and falls back to a single static render when output isn't a real terminal (piped, or `--json`), so scripts and CI logs are unaffected. ([5f019e9](https://github.com/kud/jenkins-cli/commit/5f019e9cc6125c8117ed7044c01ece72ca4d5d4e))

## 1.1.0 — 2026-07-06

### Highlights

- The `stages --graph` pipeline view has been redesigned as a vertical spine — each stage on its own line, connected by `┌─`/`├─`/`└─` — so long pipelines (20+ stages) stay readable instead of wrapping into a dense horizontal block. ([f6aefef](https://github.com/kud/jenkins-cli/commit/f6aefef4cb908e83e44346e540139feb4112a1f0))
- Stage name and duration columns are now aligned, with over-long names ellipsised to fit the terminal width, and colour is used with intent: the status glyph carries the colour, names stay neutral, durations render grey, and a failed stage's entire row goes bold red so failures jump out immediately. ([f6aefef](https://github.com/kud/jenkins-cli/commit/f6aefef4cb908e83e44346e540139feb4112a1f0))
- `stages <job>` no longer requires a build number — omit it, or pass `latest`, to target the most recent build, matching how the other commands already behave. ([f6aefef](https://github.com/kud/jenkins-cli/commit/f6aefef4cb908e83e44346e540139feb4112a1f0))

## 1.0.1 — 2026-07-06

### Highlights

- `jenkins list` with no argument now lists top-level jobs in a single request; add `--all` to recurse the whole folder tree (rendered as a tree in a terminal, or force a flat list with `--flat` — handy for piping into `grep`). ([398ce02](https://github.com/kud/jenkins-cli/commit/398ce02d46614eb87fef7911d9dab3b424b11973))
- Network calls now show a spinner on stderr so long-running requests don't look hung — it stays out of stdout and disappears automatically in pipes, CI, and dumb terminals. ([398ce02](https://github.com/kud/jenkins-cli/commit/398ce02d46614eb87fef7911d9dab3b424b11973))
- Colour output is now on by default in a real terminal, and turns off automatically for `--json`, `--no-color`, `NO_COLOR`, or when output is piped — so scripts always get clean, parseable text. ([398ce02](https://github.com/kud/jenkins-cli/commit/398ce02d46614eb87fef7911d9dab3b424b11973))
- The interactive UI's footer now shows key hints for `r` (refresh) and `t` (auto-refresh), so those controls are discoverable without checking the docs. ([398ce02](https://github.com/kud/jenkins-cli/commit/398ce02d46614eb87fef7911d9dab3b424b11973))

### Fixes

- A Jenkins connection failure (wrong URL, VPN down) used to return silently as an empty job list — it now surfaces a clear error telling you the server can't be reached. ([398ce02](https://github.com/kud/jenkins-cli/commit/398ce02d46614eb87fef7911d9dab3b424b11973))
- The selected row in the interactive build list no longer shifts columns out of alignment when you move the selection. ([398ce02](https://github.com/kud/jenkins-cli/commit/398ce02d46614eb87fef7911d9dab3b424b11973))

### Internal

- Added a GitHub Actions workflow to publish releases to npm via OIDC trusted publishing. ([a7e4275](https://github.com/kud/jenkins-cli/commit/a7e427515d1c7df8708614bc165cdbd032a1df58))

## 1.0.0 — 2026-07-03

The interactive TUI has been rewritten from the ground up on Ink/React, replacing the old neo-blessed screen. This is the headline reason for the 1.0.0 bump — everything else in this release builds on top of that new foundation.

### Highlights

- The interactive UI (`jenkins ui`) is now built on Ink/React instead of neo-blessed, giving the jobs/builds/log panels, search, filters, bookmarks, and auto-refresh a more maintainable and testable foundation. ([c7c8b3a](https://github.com/kud/jenkins-cli/commit/c7c8b3ac52cbf05cc9024e6ef8eff9877f219390))
- Log output now wraps by default with correctly aligned pane borders, instead of relying on Ink's runtime truncation, which used to overflow and corrupt the layout on wide or emoji-heavy lines; press `w` to toggle word-wrap. ([d850c79](https://github.com/kud/jenkins-cli/commit/d850c79ec4ecbdc764772a205ca518c0d8d2b3ed), [251c849](https://github.com/kud/jenkins-cli/commit/251c849b7751e0e8945cbf3eb7517d489814c8ee))
- Pressing `Enter` on a job or build now opens a contextual action menu — abort a running build, trigger a new one, open it in the browser, or view its artifacts — alongside a redesigned split-layout footer showing focus mode and status chips at a glance. ([9acb4ea](https://github.com/kud/jenkins-cli/commit/9acb4ea57f85c937b2c41dd297625492dcf9c678), [d850c79](https://github.com/kud/jenkins-cli/commit/d850c79ec4ecbdc764772a205ca518c0d8d2b3ed))
- Filtering and reading build status just got easier: `F` opens a multi-select modal to tick/untick multiple statuses at once (replacing the old single-filter dropdown), and `S` toggles log order, now defaulting to newest-first. ([c08ab72](https://github.com/kud/jenkins-cli/commit/c08ab72ebc56e3b2f0cc1a6e033e054c1518275e))
- Two new commands round out the CLI: `jenkins params <job>` lists a job's build parameter definitions, and `jenkins changes <job> [buildNumber]` shows what triggered a build and which SCM commits it contains. ([eb76c1d](https://github.com/kud/jenkins-cli/commit/eb76c1d8925364b125fa49fede245d6c83cb5c65))
- Two performance improvements make the UI feel more responsive on busy jobs: recent builds are now fetched in parallel instead of one at a time, and live-following a running build processes only newly-appended log chunks (with cached rendering) instead of re-scanning the whole buffer on every tick. ([1554186](https://github.com/kud/jenkins-cli/commit/15541865d046fadeba5b9ca2d43f1dca76e8b958))

### Fixes

- Multi-width emoji markers and stray variation-selector characters in log lines no longer misalign pane borders — all rendered log output is now sanitised to single-width characters before it reaches the terminal. ([8fec376](https://github.com/kud/jenkins-cli/commit/8fec376b73df27abac29a588b6f5e74d1e4af647))

### Documentation

- The README has been split into a multi-page docs site (interactive UI, usage, configuration, API reference, log highlighting) with a slimmed-down top-level README, aligned with the canonical kud-site structure. ([0b356cf](https://github.com/kud/jenkins-cli/commit/0b356cfcad5331645ce273124d2c0f2d63a46360), [d93073c](https://github.com/kud/jenkins-cli/commit/d93073cd6f49d83be513bc1afd8a12a74a3c2a28), [ab16337](https://github.com/kud/jenkins-cli/commit/ab16337706825e312947297eef40b5152f0d49f0))

### Internal

- Version is now resolved dynamically from `package.json` at runtime instead of being hardcoded, and the compiled `dist/` output is no longer tracked in git. ([d850c79](https://github.com/kud/jenkins-cli/commit/d850c79ec4ecbdc764772a205ca518c0d8d2b3ed))
