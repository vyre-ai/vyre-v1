# View surface: what the product cannot answer yet

Each line: the query, the shape needed, the module that should own it. Until then `live.ts` answers from the sample (or returns ok and does nothing).

| Query or action | Shape needed | Owner |
|---|---|---|
| `file.get` suggestions (`sg`) | The agent's pending change to a file as tracked changes: `{ n, agent, from, to, why }` per change. `files.review_changes` and `changesets.*` hold staged writes, not passage-level suggestions. | files |
| `file.accept`, `file.leave`, `file.undo` | Accept, leave or take back one suggestion by `{ file, n }`. Nothing maps to `changesets.approve` or `changesets.discard` per passage. | files |
| `file.say` | Sent as a chat message with the file attached, to the agent that last changed it (else the person's own Assistant). Not checked before sending: whether that agent may change the file. | chat |
| `file.get` pdf pages | `pdf` as typed pages (title, rows, footer). `previews.pages` returns images and `files.viewer_data` returns text only. | previews |
| `file.get` sheet cells with how each was made | `sheet.tabs[].rows[][] = { v, f }`. `files.viewer_data` returns sheet names and columns; `sheets.*` reads cells, but nothing says how a value was made. | files |
| `file.get` docx margin notes, pptx slides with speaker notes | `docx` pages with `note` per paragraph, `slides[]`. `previews.*` renders pictures. | previews |
| `file.get` video and audio transcript | `media.lines: [at, speaker, text][]`. No transcript capability for a file. | meetings |
| `file.get` picture size | `image.w` and `image.h`. `files.viewer_data` gives `previewUrl` only, so live uses 1600 by 1000. | files |
| `file.get` version `ago`/`who` | Names for `by` ids come from the shell's `who(id)`; the note is `reason` or "Saved". | shell |
| The Source of a value (kernel law 6) | For any cell or text: where it came from, as `{ kind, name, at, how }`. Does not exist yet; the sheet cell sentence stands in. | kernel |
| `canvas.page`, `canvas.kit` | A project page as its list of block descriptions (the page's whole description), the person's views, the blocks that can be asked back. No capability stores a page. | goals |
| `canvas.save` | Persist the changed list: `{ id, who, blocks: [{id, w}], did }`. | goals |
| `canvas.decision`, `canvas.start`, `canvas.make` | A decision button, an Action block and "Make it". | goals |
| Block data (`number`, `line`, `bars`...) | Each block's `d` filled from its `src` (Leads, Meta, Instantly). The sample holds it literally. | goals, records |
| Site preview | `sites.get` gives the address; a `view` of a site would pass `html.url` (https only) to the same sandboxed frame. Not mapped yet. | sites |
| Faces | The surface reads an optional host `VyFaces` for drawn faces and falls back to a letter disc. The shell should pass a face renderer in `SurfaceCtx`. | shell |
| Tokens | `view.css` and `canvas.css` keep the prototype's own palette on the root; they should read `ui/src/v2/tokens.css` once `s0-host` lands it. | s0-host |

- Pictures: the viewer draws only a data or blob address (a Space blob address would answer 401 to an image element). live.ts passes files.viewer_data previewUrl as is, so a picture file shows once the host turns that address into its own bytes (BlobImage already does this for React). Until then it draws the frame without the picture.
- Playback and the press-and-hold in the data surface use animation frames, so no surface reads the clock (scripts/clock-reads.test.ts).

- Live answers are empty, never the sample: file.get and canvas.page answer null and canvas.kit has no blocks until a capability exists (gaps above). Frame hardening (security review F1 to F3): a policy that loads nothing from the network, a base target first, scripts only with the start token allowscripts from a person press, and html.url only for https without sign-in or a private host.

- live.ts exports `maps` (one capability per name). `file.get` is files.viewer_data and `file.versions` is files.versions; the surface joins them. Gaps this leaves: the place name (the file says "Files"), who made a version as a name (the id shows), "12 min ago" (a map has no clock, so a version shows its date), and restoring needs the version id, which rides on the version as `vid`. Not mapped, so a read is null and an action refuses: file.accept, file.leave, file.undo, canvas.page, canvas.kit, canvas.save, canvas.decision, canvas.start, canvas.make.
