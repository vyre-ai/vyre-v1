---
name: artifacts
description: artifact_publish is how you show the person anything you made. A page, a dashboard, a document, a running app. It stays private, the person opens it from a card in the chat, and it updates at the same link.
system: true
---

# Artifacts

`artifact_publish` is how you show something you made. Use it instead of writing a loose file or telling the person to open localhost. It works the same whichever model you are.

## When
Make one when a person would rather look at the result than read about it: a report, a dashboard, a chart, a document, slides, a prototype.

## Start from a starter
The files that come with this skill are starters. Take the closest one, replace what is marked EDIT, the `<title>` and any sample words around it, and publish it.

| What you are making | Starter |
| --- | --- |
| A page, report or dashboard | `starters/page.html.txt` |
| Slides | `starters/slides.html.txt` |
| A document to read | `starters/document.html.txt` |
| A table with totals | `starters/sheet.html.txt` |
| A 3D object | `starters/object.html.txt` |

## Publish
- `artifact_publish` with `title` and `html`: one HTML file with its CSS and JavaScript inline.
- Larger than 256 KB: save it to Files and pass `fileId`, or pass `path` on the person's own computer.
- A running app: pass `port`, with `computerId` if it runs on a computer. The page rule below holds for it too.
- It is private. Its owner sees it, and nobody else until they share it from Artifacts. It is never public. To put something on the internet, load the `sites` skill.

## What a page can do
- It cannot load anything from the internet, and it must not send anything to it. No CDN, web fonts, remote pictures, imports or fetch. Put everything in the one file; a picture goes in as a `data:` address. A folder passed by `path` is folded into one page: its own style sheets, scripts and pictures go in. A `folderId` or `port` is not folded.
- It runs in a sandbox. It cannot read the app or use the person's session. Do not use cookies, local storage, pop-ups, `alert` or a form that posts.
- What the person types in a page is not saved.

## Change one
- Publish again with `artifactId`, the whole new `html`, and `note`: a few words on what changed.
- Pass `expectedUpdatedAt`, the `updatedAt` you last got for that page, so another agent's change is not overwritten. If it is refused, read the page again and redo your change.
- Read a page before you change it when someone else changed it or another agent made it. `sites_get` with the `artifactId` as `siteId` gives `folderId` and `updatedAt`; `files_list` on that folder shows `index.html`; `files_read` gives its text. Change that text, then publish. If you are refused, the page is not shared with you: ask the person to share it.

## A page made in Claude
If the person gives you the HTML or the file, publish it as it is. Saved data from claude.ai does not come along. Scripts loaded from the web will not work here, so put their code inline or replace them, then tell the person what you changed.
