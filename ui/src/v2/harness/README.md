# The surface harness

Mounts any surface folder `ui/src/v2/<mod>/` on its sample data and takes a picture. Nothing to register: every folder with an `index.ts` is found. Run on the box, in your worktree.

```
node ui/src/v2/harness/shoot.mjs --list
node ui/src/v2/harness/shoot.mjs --mod chat --view home --theme dark --out /root/wt/<lane>/chat-home-dark.png
```

Options: `--view` `--id` `--start a,b` `--theme light|dark` `--size 1280x800` `--out file.png` `--click <css>` (repeat) `--wait <css>` `--text`.
Exit 1 when the surface does not mount or the page logs an error. Copy the picture with `scp root@build.example.com:<path> .`.
The built page is `node ui/src/v2/harness/build.ts` (prints the `index.html` path); open it with `?mod=chat&view=home&theme=dark&start=a&now=<ms or ISO>&clock=frozen`.
In the page, `window.__v2` holds `surface`, `provider.calls()`, `events`, `clock` and `error`.

## What a surface must export

- `<mod>/index.ts`: `export function mount(el, ctx): Surface`. No globals; two mounts share nothing.
- `<mod>/<mod>.css`: scoped under `.v2-<mod>`, shared tokens only (`ui/src/v2/tokens.css`). A `var(--x)` with no definition fails `ui/src/v2/tokens.test.ts`.
- `<mod>/sample.ts`: `export const sample: SampleSet`. Each entry is a value or a function `(input, h) => value`; `h.invalidate()` re-runs watchers, `h.now()` is the clock. A stream is `"stream:<name>"`: a list of frames or `() => ({ frames, every })`.
- `<mod>/live.ts`: `export const maps: LiveMaps` with `get`, `act` and `stream` mapped to capabilities. Types: `ui/src/v2/provider/types.ts`.
- The live provider never answers from the sample. An unmapped read is `null`, an unmapped action rejects with `NotAvailableError`, an unmapped stream says `unavailable`; each lands in `provider.gaps()` for GAPS.md. A failed call rejects with `DataError` (`.sentence` is plain words).

## What ctx gives a surface

`ctx.now()` and `ctx.later(ms, fn)` (returns cancel) are the only clock and timer: never `Date.now` or `setTimeout`. `ctx.data.stream(name, input, { frame, state })` returns `{ send, close }`; a surface never opens a socket or holds a token. Text from data: `esc`, `setText`, `safeHref`, `setAttr` in `ui/src/v2/esc.ts`, never `innerHTML` with data. Use `ui/src` pieces (`ui/src/README-pieces.md`); ids via `mintId(prefix, ctx.now())`.

## Behaviour tests in a real browser (the node runner has no DOM)

`harness/demo/demo.test.ts` is the template. Run: `node scripts/test-run.mjs --files ui/src/v2/<mod>/<mod>.test.ts`.
`const s = await openSurface("chat", { view: "home", now: "2026-12-17T09:00:00Z" })`, then `s.click(sel)`, `s.fill`, `s.press`, `s.text(sel)`, `s.count(sel)`, `s.waitFor(sel)`, `s.say(text)`, `s.advance(ms)` (runs stream frames and `later`), `await s.calls()`, `await s.events()`, `s.errors()`. The clock is frozen, the network is blocked. End the file with `test.after(closeBrowser)`.
A script a test only spawns needs `// @reads /path` in the test so the coverage check sees it.

## Gate

`bash scripts/v2-gate.sh`, and `node /root/wt/q1-standard/scripts/v2-standard.mjs --base v2`. Real app: `node scripts/app-export.mjs` then `node ui/src/v2/harness/real.mjs --path /v2/<mod> --runs 5`.

## Rules the host enforces

- Built-in reads: `session.me` (id, name), `session.space` (id, kind, name), `session.principals` (id, name, kind, and `private` or `hidden` on an agent this person is never offered). Never map these in live.ts; they come from the runtime and follow its changes.
- Start tokens (`ctx.start`) reach a surface only on sample data (this harness). In the app they are dropped, and the app has no address that shows sample data.
- `ctx.data.act` input is never kept: the call log holds the name only, errors carry the server's sentence and not the input. Do not put a secret in a name or a start token.
- A stream connects only to the Space's own host over wss (ws only for 127.0.0.1 or localhost in development). A ticket naming another host opens nothing and the stream says `unavailable`.
- Link text from data: pass it through `stripBidi`. Links and attributes from data: `safeHref`, `setAttr` (names are matched case-insensitively; href, src, action, formaction, poster, ping and background are checked; on*, style, srcdoc and srcset are refused).

## Agent faces (from lane s8-work, ui/src/v2/faces/)

`face(el, agentId, size, { name, state })` draws one face; `faceStack(el, ids, size)` up to three plus +N; `workingDot(el, agentId?)` the small dot; `faceSvg(id, size, state)` (faces/draw.ts) for markup strings. Put `faces.css` on the page once. Sizes 16, 20, 24, 28, 32, 44. (On branch v2-s8-work until it merges.)

## Wanted

- Per-capability change events: a watch re-reads on any Space change today.

## Actions a surface sends the host (onAction)

- `{ type: "failed", what, sentence?, retry? }`: a read or action failed. The shell shows one quiet line in that surface's window, grouping repeats within 10 seconds. `sentence` is plain words (a `DataError`'s `.sentence`); `retry` is an optional function for a Try again button.
- `{ type: "history", place }`: from the shell only. The host pushes `/v2/<place>` with `pushState` (Home is `/v2`) and sends the address's place back with `surface.update({ place })` on Back and Forward. Places: `""` Home, `p/<project>`, `p/<project>/t/<thread>`, `c/<id>`, `w/<kind>[/<id>]`. `ctx.place` carries a pasted address into the first mount.

## Files from the person

`ctx.pickFile({ accept, multiple })` resolves the chosen `File[]`, or `null` on cancel. The host owns the input element. It works only inside a person's press or key (a fresh gesture) and rejects with plain words otherwise, so call it straight from the handler of the press and never from a timer or a load. One pick at a time. In tests: `s.chooseFile(sel, { name, text })` presses `sel` and answers the picker; open with `{ probePick: true }` and read `s.pickProbe()` to see the no-gesture refusal.
