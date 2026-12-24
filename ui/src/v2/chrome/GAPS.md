# Chrome surface: what the product cannot answer yet

Lane `s3-goal`, 17 Dec 2026. `live.ts` maps the side to `goals.get` and `chat.messages.list`, send to `chat.post`, and the Overview with Spent to the goal surface's own `goal.snap` (see `../goal/GAPS.md` for what that still lacks: funnel, spend by tool and thread, notes).

| Query or action | Shape needed | Owner | Today |
|---|---|---|---|
| `chrome.side.held` (the held card) | **Read mapped:** `computers.chrome.held` (b5-browser-gate, branch v2-held-list, 206a19813): cards `{id, kind: send, payment, delete or script, why, summary, requests[]}`; a person gets every card in their own Chrome; not connected is no cards. The side re-reads every five seconds on the host clock (in the extension, when the panel is shown or focused, because the extension page has no clock). Still open: Allow and Deny from the panel. Release is by kind through `computers.chrome.send`, `send_pay` and `send_delete` after the Gate approves; Don't send is `agent.held.drop`, an app to extension command. Until then Allow and Deny are answered by the sample only | gate, extension worker | cards live once v2-held-list is merged |
| `chrome.approve`, `chrome.hold` | answer a held act by its hold id: approve, or do not send | gate (`gate.holds.*`) | answered by the sample |
| `chrome.threads` for a project | the threads of a project with one state line each, needs first | threads data (`b6-threads-data`) | the goal's one chat |
| `chrome.side.thread.name` | the thread's name, written by code | threads data | "Goal chat" |
| `chrome.side.space` | the Space name | spaces | empty |
| `chrome.capsule` for a tab | tab to project: the extension's tab groups say which project a tab belongs to; the capsule passes the project (goal) id as `tab` when the group is known | extension worker | works for a goal id; any other tab shows "Not in a project" |
| `chrome.capsule.mode` working | whether an agent is working in the project now | engine | idle or paused only |
| `chrome.stop` | stop every agent of the project, and resume (`engine.stop` is by thread) | engine | answered by the sample |
| `chrome.thread.new` | start a thread in a project | threads data | answered by the sample |
| `chrome.side.live` | the live line of the thread | engine turns | null |
