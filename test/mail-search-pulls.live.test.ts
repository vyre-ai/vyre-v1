// On a real server, with a stand-in Google: an agent's mail search never takes a mailbox that has not pulled for one with no mail (the wishes run of 2 Jan: an empty first pull left
// the mailbox "pending", mail that came after it was not seen for minutes, and the agent said the mailbox was not connected).
// @reads /modules/mail/handlers/unsynced.ts /modules/google/handlers/workspace.ts
import test from "node:test";
import assert from "node:assert/strict";
import { ask, bootMailWorld, connectClaude, makeAgent, setSignInApp, signInAs, unlockVault } from "./support/mail-world.ts";
import { standIn } from "./memory-live-kit.ts";

const CLIENT = { id: "live-client.apps.googleusercontent.com", secret: "live-client-secret-GOCSPX" };

test("an empty first pull reads as synced, and a search pulls what came after it", async () => {
  const w = await bootMailWorld({ kind: "personal", engineOpenSession: standIn });
  try {
    await unlockVault(w);
    const account = await connectClaude(w);
    w.fake.open("google", "olivia@gmail.test", []);
    await setSignInApp(w, "google", CLIENT);
    const { mailboxId } = await signInAs(w, w.owner, "google", "olivia@gmail.test");
    const box = async () => (await w.owner.ok("mail.mailbox.get", { mailboxId })).mailbox as { state: string; lastSyncAt?: number };
    assert.equal((await box()).state, "syncing", "pulled and found nothing is not waiting to be connected");
    assert.equal((await box()).lastSyncAt, w.clock.t);

    const juno = await makeAgent(w.owner, "Juno", account);
    w.clock.t += 4 * 60_000;
    w.fake.deliver("olivia@gmail.test", { from: "Sam <sam@harborbakery.example>", subject: "Studio door and wifi", text: "The network is MapleStudio." });
    const found = await ask(w, w.owner, juno, 'TOOL mail_message_search {"q":"MapleStudio"}');
    assert.match(found, /Studio door and wifi/, found);
    assert.doesNotMatch(found, /Newer mail may be missing/, "it was pulled just now");
    assert.equal((await box()).lastSyncAt, w.clock.t);

    // and again later in the same way, by the list of newest mail
    w.clock.t += 4 * 60_000;
    w.fake.deliver("olivia@gmail.test", { from: "Pat <pat@harborbakery.example>", subject: "Invoice question", text: "Call me after 3pm." });
    assert.match(await ask(w, w.owner, juno, "TOOL mail_message_list {}"), /Invoice question/);

    // what the note asks for works for the agent itself, also twice in one turn
    const asked = await ask(w, w.owner, juno, `TOOL mail_sync_now {"mailboxId":"${mailboxId}"}\nTOOL mail_sync_now {"mailboxId":"${mailboxId}"}`);
    assert.match(asked, /TOOL RESULT ok .*runId/, asked);

    // a mailbox that can not be pulled: nothing found says when it last synced and what to call, never just "no mail"
    w.fake.revoke("olivia@gmail.test");
    w.clock.t += 2 * 60 * 60_000;
    const behind = await ask(w, w.owner, juno, 'TOOL mail_message_search {"q":"insurance"}');
    assert.match(behind, /do not say there is no mail\. olivia@gmail\.test has not synced since \d{4}-\d\d-\d\d \d\d:\d\d UTC: call mail_sync_now/, behind);
  } finally {
    await w.stop();
  }
});
