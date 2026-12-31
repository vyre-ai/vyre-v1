# The standard check (`scripts/v2-standard.mjs`)

A machine reads the part of the code standard a machine can read (`STANDARD.md` at the top of the repo). It looks only at what your branch added relative to `v2`: added lines and new files from `git diff --unified=0 v2...HEAD`, so old code never fails it. It runs in `scripts/v2-gate.sh` and takes about a second on a large diff.

```
node scripts/v2-standard.mjs            # against v2
node scripts/v2-standard.mjs --base v2 --json
```

Output is one line per finding, `path:line rule message`, then a count per rule, then every waiver, then a summary line. Exit 1 on any finding. Commit your work first: it reads the branch, not the working tree.

## Waiving a finding

Only a comment on the same line, with a reason: `// standard-ok: <reason>` (in CSS, `/* standard-ok: <reason> */`). The run prints every waiver, so a reviewer sees each one. A waiver with no reason is itself a finding (`waiver-reason`). A new dependency, a commit message, `file-size` and `no-raw-effect` cannot be waived: split the file, or go through the door. The one exception is the named list `KNOWN_EXCEPTIONS` in `scripts/v2-standard/evaluate.mjs` (each entry has an owner and the gap it waits on; today `ui/src/v2/work/liveview.ts`, owner `s8-work`, waiting on `ctx.data.stream` from `s0-host`). The output ends with the waiver count per rule.

## The rules and how to fix each

| Rule | What it finds | How to fix |
|---|---|---|
| `no-any` | `: any`, `as any`, `<any>`, `any[]`, `Record<string, any>` in TypeScript | Use `unknown` and narrow it, or write the real type |
| `no-ts-ignore` | A ts-ignore or ts-nocheck comment, or an expect-error comment with no reason after it | Fix the type; if the library is wrong, expect-error with the reason on the same line |
| `no-default-export` | `export default` in a new file (manifests, `*.config.*` and expo-router pages are exempt: their loader needs it) | Use a named export |
| `no-new-dependency` | A name added to any `package.json` dependency list (`@vyre/*` links are not new) | Use what exists; write the need under Wanted in the ledger. A dependency the lead approved is listed in `scripts/v2-standard/approved-deps.json` (name, exact pinned version, reason, approvedBy, date); a version bump fails again |
| `no-raw-effect` | `fetch(`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`, `localStorage`, `sessionStorage`, `indexedDB`, a database handle, or an import of a socket, HTTP, child process or database package, in `ui/src/v2/**` and `modules/**` | Surface: `ctx.data.act`. Module: go through the door. Files the door's baseline (`scripts/boundaries-io-baseline.json`, check B9) lists are left to B9 |
| `no-raw-clock` | `Date.now()`, `new Date()` with no argument, `Math.random()`, `setInterval`, a `setTimeout` used to wait, in new non-test code | Read the kernel clock or id source; in a test use the test clock |
| `no-html-from-data` | `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write` in `ui/src/v2/**` whose value has a placeholder or a joined variable not wrapped in `esc(` (when unsure it flags) | Wrap each value in `esc(x)`, or set `textContent` |
| `tokens-only` | A hex, `rgb(`, `hsl(` (and other colour function) outside `tokens.css`; `!important`, in `ui/src/v2/**/*.css` | Use a token: `var(--...)`; fix the order or selector instead of `!important` |
| `scoped-css` | A top level selector in `ui/src/v2/<mod>/*.css` not under `.v2-<mod>` (`.v2` in a file directly under `ui/src/v2/`) | Put the rule under `.v2-<mod>`; nested rules inside it are fine |
| `no-empty-catch` | `catch {}` (with or without a comment inside), `.catch(() => {})`, `.catch(() => undefined)` | Throw a typed error or return a typed result |
| `no-console` | `console.log` and the like, outside tests, `scripts/`, `tools/` and similar | Log through the log module |
| `no-todo` | A to-do, fix-me or triple-x marker in an added line | Write it under Gaps or Wanted in the ledger |
| `file-size` | A new file over 400 lines (not generated, not `sample.ts`, not under `fixtures/`) | Split by job |
| `labelled-icon-button` | A `<button` in a markup string whose content is only an `<svg` and which has no `aria-label` | Add `aria-label` and `title` |
| `manifest-complete` | In `manifests/**`, an added `outward(` with no `gate`, a gate act of `none` with no `reason`, or a `write(` with no `idem` | Declare the gate act (or none with a reason) and the idempotency. The door's conformance tests (K6, K8) still run; this catches it at the edit |
| `no-secret-in-log` | A log call or `new ...Error(` whose arguments name token, secret, password, apiKey, authorization, bearer, cookie, or a body variable | Log an id or a count, never the value |
| `no-cut-before-hide` | A text shortened with `slice(0, n)` before `redact`, `scrub` or `mask` reads it, in one statement or through a variable just above | Take keys out first, then shorten: half a key is not recognised and stays readable |
| `no-folder-left` | A test file that makes a temporary folder and never removes one | Remove it in `t.after` or `after()` |
| `no-fixed-wait` | A test that waits a fixed number of milliseconds outside a loop | Ask again until it is true, or move the test clock. To show that nothing happens, waive it with that reason |
| `all-line-breaks` | In the engine, hooks, memory, `agent/src` and `lib`: words made one line by replacing only `\n` or `\r` | Use `cutHidden()` from `lib/visible-text.ts` first, or name every line break |
| `no-bare-number` | A test that says a number is not there by looking for its bare digits. A random id holds them now and then | Look for the whole number: `/\b4100\b/` |
| `no-old-screen` | A new import from `apps/app/src` outside `v2`, by path or relative | Take the 2.0 screen, or move the shared part to `lib/` |
| `no-second-helper` | A new export named `esc`, `money`, `why`, `mintId`, or a name `lib/` already exports | Import the one there is |
| `no-raw-id` | `randomUUID(` outside `lib/ids.ts`, tests and `scripts/` | `mintId(prefix)` or `mintRecordId()` |
| `no-growing-big-file` | A source file over 1,000 lines that gets more than 30 lines longer in one join | Put the new part in a new file beside it |
| `commit-message` | A commit since `v2` with a co-author line, a "generated with" line, the robot sign, an AI maker's address, or wording that says it was made, written or reviewed with, by or using an AI or a model. A provider's name alone ("the Anthropic adapter") is product vocabulary and passes | Reword it in plain words (`git commit --amend` on an unpushed commit) |

## Limits to know

It reads text, not types. It strips comments and the inside of strings before matching, but it does not parse regular expression literals, and it only sees added lines, so a statement that a hunk cuts in half is judged on the part it can see. When a rule says it flags when unsure, that is on purpose: write the safe form or waive it with a reason.
