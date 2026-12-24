# App: what is not done and what the product cannot answer yet

## The `app` view: what is in and what is not
In: Pipeline (flow line, five stages, slim Emailed and Not now, cards, a lead opened in place with Next step and Undo), Leads (sort, filter, only the rows in view are drawn), Replies (a list, the thread, Otto's draft with Send and Edit), Numbers (three charts with numbered notes). The Leads table is a Records table (`records.query`, type `leads`); a move is `records.update`.
Not in (the next slice): Deals with gates, Flow, Calendar, "+ View", Shows (what a card shows, group by, columns), dragging a card, the lead card's Timeline, Details and Related, Share this app, and the "..." menu. Leads now mounts the shared table (`ui/src/v2/table/`, `mountTable`): index.ts lifts its box out of each redraw and gives it the new rows. The Pipeline is a board, not a table, so it stays as it is.

## Old note: the prototype's `app` view
The prototype's `app` view has Pipeline, Deals (with gates), Flow, Calendar, Leads, Replies, Numbers, "+ View", the lead card, Shows, Share this app, and the "..." menu (Change it by asking, What it uses, History, Remove).
This slice ports `gallery` (and the card of one app), `build` and `site`. The `app` view is the next slice. It needs a table's rows and a stage field from Records (`records.query`), which the surface has no query for yet.
The Email designs card (`gcard=emails`, with its three mails and "make the button say ...") opens as a plain card here.

## What the product cannot answer yet
`live.ts` answers what 1.0 has: `sites.list`, `sites.get`, `sites.deployments`, `sites.env_list`, `sites.logs_read`, `sites.previews`, `sites.rollback`, `sites.promote`, `sites.env_set`.

| Query or action | Shape needed | Owner |
|---|---|---|
| `build.get`, `build.start`, `build.progress` | A proposal an agent drafts for a goal: data, screens, logic, skill, then a build that reports steps done (0 to 7) | agents, sites |
| `app.describe` | An agent takes "describe what you need" and returns a drafting line | agents |
| `site.ask` and `site.fix` | An agent changes a site in a preview from a sentence, and retries a failed build. They are agent runs, not reads | agents, sites |
| `Site.live` and `Site.preview` as a drawn page | A visitor's picture of the page. The surface draws a page only from `{ hero, price, btn }` (the sample). A live site shows its address; a sandboxed frame of the site itself is a later decision, because a site is outside content | sites, previews (`previews.render` gives a picture) |
| `Site.changes` for a preview | Before and after for each change the preview holds, with a name. `sites.previews` has a commit message only | sites |
| `Site.vars[].what`, `.from`, `.exp` | A line saying what a variable is for, where its value came from, and when it expires | sites, vault |
| Secret Show, Copy, Change, Renew, and "add NAME=value" | The prototype lets a person show a secret for 30 s after a fingerprint check, copy it, change it with a check against the service, and renew it. This slice does none of them: a secret's value never reaches the surface, and the page offers "See these in the Vault" instead. They need `vault` capabilities with a presence check, and a security review | vault |
| `Site.visits`, `Site.visitsLine` | Visits and form fills per day (`sites.metrics`), and for an app who opened it and how often | sites |
| `Site.members` | Who can open an app | access |
| `AppCard.by`, `.used`, `.for` | Who built an app, when it was last used, and what goal it is for. `sites.list` has an owner and a time only | sites |

| `outreach.get` replies, numbers, sentToday, nextSend | Replies with the question, Otto's drafted answer and the reason it waits; the three chart series with their notes; sends today and the next send | agents (the app's skill), loops |
| `outreach.send` | Send a drafted answer through `mail.send` as the gate allows (held and suppressed come back as they are) | mail |
| `outreach.undo` | Take a move back: Records has versions (`records.restore_version`), the surface needs one call that restores a row's last version | records |
| Leads field names | `leads` fields `clinic`, `person`, `role`, `city`, `tz`, `step`, `lastTouch`, `email`, `seats` are the prototype's. The real table's names come from the build step | records |
| `outreach.deal` (move, fill, set), `outreach.gate`, `outreach.flow` | Deals as a Records table with a stage field and per stage requirements; an agent run that looks a value up in Stripe and fills a row; a gate stored on the stage; the campaign's steps, edges and rule words as data an agent can change. Today `live.ts` returns no deals, no gates and no flow | records, agents, sites |
| `Calendar.sent`, `.huddles`, call marks | Sends per day (loops), huddles (scheduler-api), and booked call times (calendar events linked to leads) | calendar, loops |

## After the shared providers (17 Dec)
`live.ts` now exports `maps`: one capability per name. Mapped: `apps.list` (`sites.list`), `site.get` (`sites.get`: one deploy, no preview, no variables, no visits), `site.logs` (`sites.logs_read`), `outreach.get` (`records.query`, type `leads`: leads only), and the actions `site.back` (`sites.rollback`), `site.promote` (`sites.promote`), `site.var` (`sites.env_set`, plain values only) and `outreach.move` (`records.update`). After a site action the surface reads `site.get` again.
Not mapped: `build.get`, `build.progress`, `build.start`, `app.describe`, `site.fix`, `site.ask`, `outreach.undo`, `outreach.send`, `outreach.deal`, `outreach.gate`, `outreach.flow`, and everything in `outreach.get` but the leads (replies, numbers, deals, gates, flow, calendar). A second read for the deploy list (`sites.deployments`) and the variables (`sites.env_list`) would need one capability per name to give them.
