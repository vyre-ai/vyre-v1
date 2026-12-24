# Work: what the product cannot answer yet

Surface `ui/src/v2/work/`. Each gap names the query or action in `queries.ts`, the shape needed, and the module that should own it. `live.ts` answers everything else from `modules/computers` and `modules/terminal` today. I did not edit either module (lanes `b5-browser-gate` and `b2-secrets` hold them); items 1 to 8 are what I need from them.

## Needs `modules/computers` (lane b5-browser-gate)

1. **One browser per project, shared by its threads.** Today a browser is one profile per agent (`computers.browser.*` all take `agentId`), so in a project or a goal `live.ts` shows one tab for each agent on it that has a browser, the lead's first; an agent's id shows its own. Needed: a browser that belongs to a project (or a chat) and every capability below taking `browserId`. Shape: `projects.browser { projectId } -> { browserId, agents: string[] }`. Owner: computers, with projects naming it.
2. **Tabs.** No capability lists the Space browser's tabs (`computers.chrome.tabs` is for a computer's Chrome or the person's own; `profile.tabs` is a count). The surface shows one "Browser" tab. Needed: `computers.browser.tabs { browserId } -> { tabs: Array<{ tabId, url, title, active, threadId?, agentId?, working, sleptAt? }> }`. Query: `work.state` (tabs). Owner: computers (sbrowser already runs `chrome_tabs`, room.ts).
3. **Tab actions.** New, close, use, navigate, back, forward, reload for the Space browser. Needed: `computers.browser.tab { browserId, action: "new" | "close" | "use" | "reload" | "back" | "forward" | "go", tabId?, url? } -> { tab }`. Actions: `work.new` (tab), `work.close` (tab), `work.reload`. Today these answer `{ ok: false }`.
4. **Tabs marked by thread.** The tab a thread works in shows that agent's face, and the thread opens from it. `tabs[].threadId` and `agentId` above carry it. Today the one tab carries the profile's agent.
5. **Sleep after five idle minutes, per tab, sign-in kept.** The profile sleeps as a whole when idle (`state: "asleep"`, `computers.browser.warm` wakes it). Needed per tab: `sleptAt` on the tab and `computers.browser.tab { action: "wake" }` (cookies stay in the profile). Action: `work.wake` (tab). Today it wakes the whole browser.
6. **Recently closed.** `work.state.closed`. Needed: `computers.browser.closed { browserId } -> { closed: Array<{ title, url, at }> }` and `tab { action: "restore", index }`. Action: `work.restore`.
7. **Change events.** Every `computers.browser.*` capability says `Emits: none`, so a watched `work.state` re-reads only when something else changes. Needed: `browser.changed { browserId }` (tab opened, closed, slept, control taken, line changed) and `browser.pointer { browserId }` is not needed (the pointer is read with the state).
8. **A tab that needs the person's sign-in.** The sheet ("Meta needs your sign-in, Sign in here, Run in my Chrome") needs `tabs[].signin: { site }` set when the agent called `computers.browser.ask_signin`, and `computers.browser.move_to_my_chrome { browserId, tabId }` for "Run in my Chrome" (placement). Today the sheet never shows live, and `work.signin` "mychrome" does nothing.

## Needs `modules/terminal` (lane b2-secrets)

9. **Terminals of a project.** `terminal.list` filters by host, not by project; `live.ts` keeps the `agent_computer` terminals of the agents on the project or goal. A place with nothing open has no button to start a terminal. Needed: `terminal.list { projectId }`.
10. **A line for the capsule and the minutes a job has run.** Terminal tabs show "check list, 4 min" and the capsule says what the agent is doing in it. `terminal.status` gives `lastLine` and `lastCommand`; needed: `terminal.list` rows with `startedAt` (the surface cannot read a clock) and `line` in the agent's words.
11. **Finished jobs leave the strip.** "Finished at 13:02, exit 0. This tab leaves the strip at 13:07." Needed: `finishedAt`, `exitCode` and a retention the module applies, so a finished terminal drops out of `terminal.list` by itself.
12. **Output as a feed, not a re-read.** `work.term` reads `terminal.read { lines: 400 }` on every change. Needed: a change event per terminal (`terminal.output { terminalId, next }`) so a watch re-reads only when there is new output, or use `terminal.attach` with `terminal.stream` (a socket, which a surface may not hold without a clock for pings).

## Needs the host or the shell (lane s0-host)

13. **The person's colour.** Their id comes from the session, so only their own take-over counts, and only for the tab or terminal they took. Left: the ring on the tab uses `state.me.color`, which nobody passes yet.
14. **Done: the socket and the clock.** The live picture now opens through `ctx.data.stream("work.frames")`; the provider opens, pings and reconnects it. Left: `computers.browser.stream` answers no frame size, so the view takes it from the first frame.
15. **Agent faces in plain DOM.** Done: `ui/src/v2/faces/` draws them and Work uses it. The person's own face (the "You have control" capsule) is still a letter in a circle until the host says who they are (`state.me`).
16. **Cross-project list.** `work.list` lists the browsers `computers.browser.profiles` returns (one row per agent). With item 1 it lists projects.
17. **The pointer's frame.** `computers.browser.pointer` gives x and y but not the frame's size; the surface assumes 1280 by 800 (browserd's ceiling). Needed: `width` and `height` in its answer.
