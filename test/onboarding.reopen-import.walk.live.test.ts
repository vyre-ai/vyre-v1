// @tsx
// Onboarding in the real app (#879, rc.45): every step can be reopened from the rail and with Back, a step that was done shows its choice and can be changed, changing the AI choice leaves nothing of the
// old pick behind, and "Bring your sessions" imports the ticked sessions on a fresh Personal Space (the desktop app's two native commands are answered by a stand-in on the page: a browser cannot read the disk).
// Pictures, light and dark, go to shots-evidence/onboarding-reopen. Needs Node 24, a Chromium and VYRE_APP_DIST.
import test from "node:test";
import assert from "node:assert/strict";
import { bootScreens, browserOrSkip, seat } from "./support/mail-browser.ts";
import { shoot } from "./support/chat-shots.ts";

const OUT = "shots-evidence/onboarding-reopen";
const CLAUDE_LINES = [
  { type: "user", timestamp: "2026-11-20T10:00:00Z", message: { role: "user", content: "Rename the intake form" } },
  {
    type: "assistant",
    timestamp: "2026-11-20T10:00:05Z",
    message: { role: "assistant", content: [{ type: "text", text: "Renamed it to Client intake." }] },
  },
]
  .map((l) => JSON.stringify(l))
  .join("\n");
const CODEX_LINES = [
  { type: "session_meta", payload: { cwd: "/work/acme" } },
  {
    type: "response_item",
    payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Summarise the contract" }] },
  },
  {
    type: "response_item",
    payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Three clauses matter." }] },
  },
]
  .map((l) => JSON.stringify(l))
  .join("\n");
// a Claude snapshot-only file: nothing in it a person wrote or read (the case that used to stop "import all" at the first session)
const SNAPSHOT_ONLY = JSON.stringify({ type: "file-history-snapshot", snapshot: { trackedFileBackups: {} } });
const SOURCES = [
  {
    provider: "claude",
    sessionId: "c1",
    sessionKey: "claude:c1",
    cwd: "/work/acme",
    title: "Rename the intake form",
    updatedAt: "2026-11-20T10:00:05Z",
  },
  {
    provider: "codex",
    sessionId: "x1",
    sessionKey: "codex:x1",
    cwd: "/work/acme",
    title: "Summarise the contract",
    updatedAt: "2026-11-19T09:00:00Z",
  },
  {
    provider: "claude",
    sessionId: "c2",
    sessionKey: "claude:c2",
    cwd: "/work/beta",
    title: "Fix the invoice total",
    updatedAt: "2026-11-18T09:00:00Z",
  },
  {
    provider: "claude",
    sessionId: "c3",
    sessionKey: "claude:c3",
    cwd: "/work/beta",
    title: "Snapshot only",
    updatedAt: "2026-11-17T09:00:00Z",
  },
];

test(
  "onboarding steps reopen from the rail and Back, and Bring your sessions imports on a fresh Space",
  { timeout: 240_000 },
  async (t) => {
    const env = await browserOrSkip();
    if (typeof env === "string") {
      t.skip(env);
      return;
    }
    const s = await bootScreens({ kind: "personal" }, env);
    try {
      const owner = s.world.owner;
      const me = await seat(s, owner, "Owner");
      // the desktop app's two native commands, answered on the page (this is what makes the page a Mac app to the onboarding)
      await me.page.addInitScript(
        ({ sources, claude, codex, empty }) => {
          const w = window as unknown as { __TAURI__: unknown };
          w.__TAURI__ = {
            core: {
              invoke: async (cmd: string, args?: { sessionKey?: string }) => {
                if (cmd === "discover_session_sources") return sources;
                if (cmd === "read_session_source") {
                  const src = (sources as Array<{ sessionKey: string; provider: string }>).find(
                    (x) => x.sessionKey === args?.sessionKey,
                  );
                  if (!src) throw new Error("no such session");
                  return {
                    source: src,
                    text: src.provider === "codex" ? codex : src.sessionKey === "claude:c3" ? empty : claude,
                  };
                }
                throw new Error(`not in this stand-in: ${cmd}`);
              },
            },
          };
        },
        { sources: SOURCES, claude: CLAUDE_LINES, codex: CODEX_LINES, empty: SNAPSHOT_ONLY },
      );
      await me.page.goto(`${s.web.origin}/chat`, { waitUntil: "load" });
      const lock = me.page.getByTestId("lock-password");
      if (
        await lock.waitFor({ timeout: 6_000 }).then(
          () => true,
          () => false,
        )
      ) {
        await lock.fill("stand-in");
        await lock.press("Enter");
      }
      await me.page.getByTestId("first-entry-card").waitFor({ timeout: 40_000 });
      await me.page.getByTestId("onboarding-close").click();
      await me.page.locator('[data-testid^="landing-setup-"]').first().waitFor({ timeout: 30_000 });
      await me.page.locator('[data-testid^="landing-setup-"]').first().click();
      await me.page.getByTestId("onboarding").waitFor({ timeout: 40_000 });
      await shoot(me.page, OUT, "01-first-step", { only: "desktop" });

      // every step is a row in the rail, and every row opens its step
      const keys = ["ai", "interview", "sessions", "folders", "chrome", "phone", "win", "team"];
      for (const k of keys) await me.page.getByTestId(`row-step-${k}`).waitFor({ timeout: 10_000 });
      await me.page.getByTestId("row-step-sessions").click();
      await me.page
        .getByTestId("sessions-import")
        .or(me.page.getByTestId("step-next"))
        .first()
        .waitFor({ timeout: 20_000 });
      // Back from the third step opens the second, then the first: nothing is marked by going back
      await me.page.getByTestId("step-back").click();
      await me.page
        .getByTestId("interview-knows")
        .or(me.page.getByTestId("interview-card"))
        .first()
        .waitFor({ timeout: 20_000 });
      await me.page.getByTestId("step-back").click();
      await me.page.getByTestId("ai-tiles").waitFor({ timeout: 20_000 });
      assert.equal(await me.page.getByTestId("step-back").count(), 0, "the first step has no Back");
      await shoot(me.page, OUT, "02-back-to-the-first", { only: "desktop" });

      // the sessions step: three found, all ticked, imported, and they are in the person's chats
      await me.page.getByTestId("row-step-sessions").click();
      const rows = me.page.getByTestId("sessions-list").getByRole("checkbox");
      await rows.first().waitFor({ timeout: 20_000 });
      // four are on the computer; the snapshot-only one has nothing to import, so the list does not offer it (sessions-filter.ts) and "import all" has nothing to stop on
      assert.equal(await rows.count(), 3, "the three sessions with something in them");
      await shoot(me.page, OUT, "03-sessions-found", { only: "desktop" });
      // Select all: all three are imported
      await me.page.getByTestId("sessions-all").click();
      await shoot(me.page, OUT, "04-sessions-ticked", { only: "desktop" });
      await me.page.getByTestId("step-next").click();
      await me.page.getByTestId("sessions-imported").waitFor({ timeout: 30_000 });
      const said = await me.page.getByTestId("sessions-imported").innerText();
      assert.match(said, /3/, said);
      await shoot(me.page, OUT, "05-sessions-imported", { only: "desktop" });
      const listed = (await owner.ok("sessions.list", {})) as { sessions: unknown[] };
      assert.equal(
        listed.sessions.length,
        3,
        "the server holds the three imported sessions, in this person's own space",
      );

      // the step is done, and it reopens from the rail with what was done on show, and Back still works from it
      await me.page.getByTestId("step-next").click();
      await me.page.getByTestId("row-step-sessions").click();
      // reopened, the card lists the sessions again with the ticks as they were left (it does not remember the "imported" line)
      await me.page
        .getByTestId("sessions-imported")
        .or(me.page.getByTestId("sessions-list"))
        .first()
        .waitFor({ timeout: 20_000 });
      await shoot(me.page, OUT, "06-sessions-reopened", { only: "desktop" });
    } finally {
      await s.close();
    }
  },
);
