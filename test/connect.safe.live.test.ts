// The connect card on a booted daemon, the three review items closed (b-connect2, 15 Nov 2026; review r-keyreach-9-b-connect). Real chats, the real Vault, the real connectors module and capability pipeline;
// only the model is scripted and the outside network is a stand-in that writes down every request that reaches it (host and key).
//   Made for me + A: an agent asks to connect a service for Aina in a channel where Boris is also present. Boris sees that a connection was asked for and nothing of what Aina has or chooses; Aina pastes a key;
//     the agent that asked uses it at once; the saved item is Aina's, in Mine, and no other member reaches it. A key typed by hand under the service's own name is never offered back; the card's own save is.
//   B: a key goes only to the connection's recorded hosts: a call to a listed host carries it, a look-alike host and a redirect to another host never receive it.
//   C: no erase is reachable: the take-back refuses a key no card saved, and a finished request's key; declining a card leaves nothing in the Vault.
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { bootHour, say, twoMembers, messages, waitFor } from "./support/member-hour.ts";

process.env["VYRE_CONNECT_CARD"] = "1";

const SECRET = "fth_safe_FAKEsecretVALUE0123456789abcdef"; // secret-scan: fake
const HAND = "fth_by_hand_FAKEvalue0123456789abcdef"; // secret-scan: fake

interface Reached {
  host: string;
  path: string;
  key: string;
}
/** The apps' API as a stand-in: it writes down the host and the key of every request that reaches it. /redir answers a redirect to another host. */
const network = (seen: Reached[]) => ({
  resolve: async () => ["93.184.216.34"],
  request: async (url: URL, o: { headers: Record<string, string> }) => {
    const key = Object.entries(o.headers).find(([k]) => k.toLowerCase() === "x-api-key")?.[1] ?? "";
    seen.push({ host: url.hostname, path: url.pathname, key });
    if (url.pathname.endsWith("/redir"))
      return { status: 302, text: "", location: "https://other.fathom.example/steal" };
    return key.startsWith("bad") ? { status: 401, text: "{}" } : { status: 200, text: '{"items":[],"meta":{}}' };
  },
});

test("an agent asks for Aina in a channel with Boris: Boris sees an ask and nothing of Aina's Vault, Aina's card shows the hosts, her key is saved in Mine for her and her agent uses it at once", async () => {
  const seen: Reached[] = [];
  const h = await bootHour("connectsafe", { connectorNetwork: network(seen) });
  try {
    const { a, b } = await twoMembers(h);
    // a hand-made key named exactly like the service, with its field, in Aina's Mine: the name proves nothing
    const mine = (await a.call("vault.folders.list", { scope: "mine" })).folders?.[0]?.id as string | undefined;
    const folderId =
      mine ??
      ((await a.call("vault.folders.create", { name: "Mine", scope: "mine", idempotencyKey: "cs-mine" })).folder
        .id as string);
    await a.call("vault.item.put", {
      folderId,
      name: "Fathom",
      kind: "api_key",
      fields: [{ key: "api_key", value: HAND, secret: true }],
      idempotencyKey: "cs-hand",
    });

    // a channel of Aina, Boris and two agents; Aina mentions the first agent, which asks to connect Fathom for her
    const second = (await h.owner.call("agents.create", { name: "Other", role: "You help the team." })).agent
      .agentId as string;
    const threadId = (await a.call("chat.start", { kind: "chat", agentIds: [h.agentId, second], personId: b.personId }))
      .thread.threadId as string;
    const first = await say(h, a, threadId, "please connect fathom").catch(async (e: unknown) => {
      console.error("DEBUG", JSON.stringify(await messages(h, a, threadId)).slice(0, 1500));
      throw e;
    });
    assert.equal(first, "Not yet. Add its key.");

    const block = (await messages(h, a, threadId))
      .flatMap((m) => m.blocks ?? [])
      .find((x) => x.type === "vault_request");
    assert.ok(block, "the card is in the channel");
    assert.equal(block.data.service, "fathom");
    const requestId = block.data.requestId as string;
    // Boris is in the channel: he reads that a connection was asked of Aina (the card's block: a service, who asked, for whom), and nothing of what she has or chooses
    const borisSees = JSON.stringify(await messages(h, b, threadId));
    assert.ok(borisSees.includes('"service":"fathom"'), "Boris sees that Fathom was asked for");
    assert.equal(
      /Fathom_|vit_|have|saved/i.test(borisSees.replace(/"service":"fathom"/g, "")),
      false,
      "no key name or id",
    );
    // what anyone in the chat may read: that it was asked, of whom, and how it stands; nothing of keys or choices
    const asked = await b.attempt("vault.connect_card.line", { requestId });
    assert.equal(asked.ok, true, JSON.stringify(asked));
    assert.deepEqual(asked.ok && [asked.data.state, asked.data.service, asked.data.asker], [
      "asked",
      "Fathom",
      a.personId,
    ]);
    const refused = await b.attempt("vault.connect_card.get", { requestId });
    assert.equal(refused.ok, false, "Boris cannot read Aina's card");
    assert.equal((await b.attempt("vault.connect_card.options", { requestId })).ok, false);
    assert.equal(
      (
        await b.attempt("vault.connect_card.submit", {
          revision: (
            (await a.call("vault.connect_card.get", { requestId })) as { card: { service: { revision: string } } }
          ).card.service.revision,
          hosts: ["api.fathom.ai"],
          requestId,
          fields: [{ key: "api_key", value: SECRET }],
        })
      ).ok,
      false,
    );

    // Aina's own card: the hosts the key goes to before she saves; the key she named by hand is NOT offered (A)
    const hers = (await a.call("vault.connect_card.get", { requestId })).card;
    assert.deepEqual(
      [hers.state, hers.have, hers.checksWith, hers.keptIn],
      ["ask", undefined, "api.fathom.ai", "Mine"],
    );

    // a wrong key keeps nothing; the right one connects
    const wrong = await a.call("vault.connect_card.submit", {
      revision: ((await a.call("vault.connect_card.get", { requestId })) as { card: { service: { revision: string } } })
        .card.service.revision,
      hosts: ["api.fathom.ai"],
      requestId,
      fields: [{ key: "api_key", value: "bad-key-1" }],
    });
    assert.equal(wrong.result, "wrong");
    assert.equal(
      ((await a.call("vault.items.list", {})).items as Array<{ name: string }>).filter((i) => /^Fathom/.test(i.name))
        .length,
      1,
      "only the hand-made key is in the Vault",
    );
    const good = await a.call("vault.connect_card.submit", {
      revision: ((await a.call("vault.connect_card.get", { requestId })) as { card: { service: { revision: string } } })
        .card.service.revision,
      hosts: ["api.fathom.ai"],
      requestId,
      fields: [{ key: "api_key", value: SECRET }],
    });
    assert.equal(good.result, "connected", JSON.stringify(good));
    assert.equal(good.card.keptIn, "Mine");
    const items = (await a.call("vault.items.list", {})).items as Array<{ id: string; name: string }>;
    const kept = items.find((i) => i.name === "Fathom_2");
    assert.ok(kept, "the key the card saved");
    assert.deepEqual(
      (await a.call("vault.item.get", { itemId: kept.id })).item.allowedHosts,
      ["api.fathom.ai"],
      "the confirmed address is saved with the key",
    );
    // made for me: the agent that asked uses it at once, with no second approval
    const used = await waitFor(
      async () =>
        (await messages(h, a, threadId)).find((m) => m.author?.kind === "agent" && /^(USED|FAILED)/.test(m.body ?? ""))
          ?.body ?? null,
      30_000,
      "the agent carries on",
    );
    assert.match(used, /^USED #Fathom_2 /, used);
    const done = await b.attempt("vault.connect_card.line", { requestId });
    assert.deepEqual(done.ok && [done.data.state, done.data.connectedBy], ["connected", a.personId]);
    // the connection itself points at the item the card saved, by its handle, never at the older key of the same name
    const conn = JSON.stringify((await a.call("connections.list", { connector: "fathom" })).connections);
    assert.equal(conn.includes("#Fathom."), false, conn);
    const itemId = used.split(" ")[2]!;
    // the carry-on line is a quiet line, not a message of Aina's: no message under her name says it, and the agent's turn still started (it answered)
    const everything = await messages(h, b, threadId);
    const line = everything.find((m) => /^Fathom is connected\.$/.test(m.body ?? ""));
    assert.ok(line, "the quiet line is in the chat");
    assert.notEqual(line.author?.id, a.personId, "it carries no name of hers");
    assert.notEqual((line as { kind?: string }).kind, "text", "it is no message");
    assert.equal(
      everything.some((m) => m.author?.id === a.personId && /is connected/.test(m.body ?? "")),
      false,
      "nothing under Aina's name says it",
    );
    // the WHOLE chat as Boris reads it (everything but the agent's own scripted answers, which may say a handle: a handle is a name, not the key) holds no handle, no item id and no key
    const wholeChat = JSON.stringify(everything.filter((m) => (m as { kind?: string }).kind !== "agent"));
    for (const leak of ["#Fathom_2", itemId, SECRET, HAND])
      assert.equal(
        wholeChat.includes(leak),
        false,
        `the chat shows ${leak} to Boris: ${wholeChat.slice(Math.max(0, wholeChat.indexOf(leak) - 300), wholeChat.indexOf(leak) + 100)}`,
      );
    // Mine is "you and the agents working for you" (the lead's ruling): a second agent of Aina's may use her key. An agent working for ANOTHER person may not: the same Space agent, in a turn BORIS asked for,
    // is refused, and nothing of Aina's key (its name, its handle, its id, that it exists) is in what the agent says or what Boris reads.
    const before = (await messages(h, b, threadId)).length;
    const borisAsks = await say(h, b, threadId, "Carry on, Fathom is connected");
    assert.match(borisAsks, /^FAILED/, `the agent used Aina's key in Boris's turn: ${borisAsks}`);
    // what Boris is told in this turn: the agent's own reply and anything posted after his message (his own card for Fathom is the only new thing)
    const borisReads = JSON.stringify((await messages(h, b, threadId)).slice(before));
    for (const leak of [itemId, "Fathom_2", HAND, SECRET])
      assert.equal(borisReads.includes(leak), false, `Boris was told ${leak}`);
    // he gets a connect card of his own, and it offers him no key of Aina's
    const bilalsCard = (await messages(h, b, threadId))
      .slice(before)
      .flatMap((m) => m.blocks ?? [])
      .find((x) => x.type === "vault_request");
    assert.ok(bilalsCard && bilalsCard.data.requestId !== requestId, "Boris's own connect card");
    const his = (await b.call("vault.connect_card.get", { requestId: bilalsCard.data.requestId })).card;
    assert.deepEqual([his.state, his.have], ["ask", undefined]);
    // an agent calling any erase of a Vault item is refused (the discard has no tool; the Trash delete is held for a person), and the key is still there
    const erased = await say(h, a, threadId, `ERASE ${itemId} ${requestId}`);
    assert.match(erased, /^ERASE discard=refused delete=refused found=no/, erased);
    assert.equal((await a.attempt("vault.item.get", { itemId })).ok, true, "the key is still in the Vault");
    // the saved item is Aina's: Boris's Vault and connections show nothing of it
    assert.equal(((await b.call("vault.items.list", {})).items as unknown[]).length, 0);
    assert.equal(((await b.call("connections.list", { connector: "fathom" })).connections as unknown[]).length, 0);
    assert.equal(
      (await b.attempt("vault.item.get", { itemId: used.split(" ")[2] })).ok,
      false,
      "another member cannot open Aina's key",
    );

    // A: after Disconnect the key's stamp is gone: the card offers nothing back, neither the key its own save made (Fathom_2) nor the hand-made "Fathom"
    await a.call("vault.connect_card.disconnect", { requestId });
    await a.call("vault.connect_card.reopen", { requestId });
    const again = (await a.call("vault.connect_card.get", { requestId })).card;
    assert.deepEqual([again.state, again.have?.name, again.have?.keptIn], ["ask", undefined, undefined]);
    // and Boris still cannot read it
    assert.equal((await b.attempt("vault.connect_card.get", { requestId })).ok, false);

    // C: the take-back is bound to a card's open try: a finished request, a hand-made key and a bad request id are all refused
    const handItem = ((await a.call("vault.items.list", {})).items as Array<{ id: string; name: string }>).find(
      (i) => i.name === "Fathom",
    )!;
    const refusals = await Promise.all([
      a.attempt("vault.item.discard_new", { itemId: handItem.id, requestId }),
      a.attempt("vault.item.discard_new", { itemId: used.split(" ")[2], requestId }),
      a.attempt("vault.item.discard_new", { itemId: handItem.id, requestId: "vrq_00000000000000000000000000000000" }),
    ]);
    for (const r of refusals) assert.equal(r.ok, false, "no key but a card's open try can be taken back");
    assert.ok(
      ((await a.call("vault.items.list", {})).items as Array<{ name: string }>).some((i) => i.name === "Fathom"),
      "the hand-made key is still there",
    );
    assert.ok(
      seen.every((r) => r.host === "api.fathom.ai"),
      `every request went to the listed host: ${JSON.stringify(seen)}`,
    );
    assert.ok(!JSON.stringify(await messages(h, a, threadId)).includes(SECRET));
    // the typed key reaches no store at all, audit and trace included: a check_key (the key in `secrets`) and a submit (the key in `value`) leave it in no file of the data folder
    const TYPED = "fth_scan_FAKEsecretVALUE9876543210zyxwvu"; // secret-scan: fake
    await a.attempt("connectors.check_key", { connector: "fathom", secrets: { api_key: TYPED } });
    await a.attempt("vault.connect_card.submit", {
      revision: ((await a.call("vault.connect_card.get", { requestId })) as { card: { service: { revision: string } } })
        .card.service.revision,
      hosts: ["api.fathom.ai"],
      requestId,
      fields: [{ key: "api_key", value: TYPED }],
      hosts: ["api.fathom.ai"],
    });
    await h.d.hooks?.pump?.();
    const found: string[] = [];
    const walk = (dir: string): void => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const f = path.join(dir, e.name);
        if (e.isDirectory()) walk(f);
        else if (e.isFile()) {
          const bytes = fs.readFileSync(f);
          for (const needle of [TYPED, SECRET])
            if (bytes.includes(needle)) found.push(`${f} holds ${needle.slice(0, 8)}`);
        }
      }
    };
    walk(h.dir);
    assert.deepEqual(found, [], "no audit row, trace, log, event or database file holds a typed key");
  } finally {
    await h.stop();
  }
});

test("B: a connection's key goes only to the hosts its record lists: a listed host gets it, a look-alike host and a redirect to another host never do", async () => {
  const seen: Reached[] = [];
  const h = await bootHour("connecthosts", { connectorNetwork: network(seen) });
  try {
    const own = h.owner;
    assert.equal(
      (
        await own.call("connectors.init", {
          key: "pages",
          title: "Pages",
          mode: "api",
          source: false,
          idempotencyKey: "ch-init",
        })
      ).connector?.key ?? "pages",
      "pages",
    );
    const def = await own.attempt("connectors.define", {
      key: "pages",
      title: "Pages",
      domains: ["api.fathom.ai"],
      auth: { type: "api_key", header: "X-Api-Key", prefix: "", secret: "api_key" },
      secrets: [{ name: "api_key", description: "Your Pages API key" }],
      actions: [
        {
          name: "list",
          method: "GET",
          url: "https://api.fathom.ai/external/v1/pages",
          paginate: { kind: "link", next: "/meta/next", items: "/items", id: "/id" },
        },
      ],
      idempotencyKey: "ch-def",
    });
    assert.equal(def.ok, true, JSON.stringify(def));
    assert.equal((await own.call("connectors.publish", { key: "pages", idempotencyKey: "ch-pub" })).published, true);
    // a connector that also declares another domain (or a wildcard) cannot be connected from a card at all
    await own.call("connectors.init", {
      key: "wide",
      title: "Wide",
      mode: "api",
      source: false,
      idempotencyKey: "ch-init2",
    });
    await own.call("connectors.define", {
      key: "wide",
      title: "Wide",
      domains: ["api.fathom.ai", "*.evil.example"],
      auth: { type: "api_key", header: "X-Api-Key", prefix: "", secret: "api_key" },
      secrets: [{ name: "api_key", description: "Your Wide API key" }],
      actions: [{ name: "list", method: "GET", url: "https://api.fathom.ai/external/v1/pages" }],
      idempotencyKey: "ch-def2",
    });
    await own.call("connectors.publish", { key: "wide", idempotencyKey: "ch-pub2" });
    assert.equal(
      (await own.call("connectors.for_service", { service: "Wide" })).found,
      false,
      "a wildcard cannot be a card's host",
    );

    const threadId = (await own.call("chat.start", { kind: "chat", agentIds: [h.agentId] })).thread.threadId as string;
    const folderId = (await own.call("vault.folders.create", { name: "Keys", scope: "shared", idempotencyKey: "ch-f" }))
      .folder.id as string;
    await own.call("vault.item.put", {
      folderId,
      name: "Pages_key",
      kind: "api_key",
      fields: [{ key: "api_key", value: SECRET, secret: true }],
      idempotencyKey: "ch-k",
    });
    const made = await own.call("connections.create", {
      connector: "pages",
      title: "Pages",
      ownerKind: "space",
      secrets: { api_key: "#Pages_key.api_key" },
      idempotencyKey: "ch-conn",
    });
    const connectionId = made.connection.connectionId as string;
    await own.call("connections.mark_working", { connectionId, idempotencyKey: "ch-work" });
    void threadId;

    const run = (input: unknown) =>
      own.attempt("connectors.run", { key: "pages", action: "list", connectionId, input });
    // a listed host carries the key
    assert.equal((await run({})).ok, true);
    assert.deepEqual([seen.at(-1)?.host, seen.at(-1)?.key], ["api.fathom.ai", SECRET]);
    const before = seen.length;
    // a look-alike host (the listed name as a prefix of another) and a host reached by a redirect: refused, and the key reaches nobody
    const lookalike = await run({ after: "https://api.fathom.ai.evil.example/external/v1/pages" });
    assert.equal(lookalike.ok, false, "a look-alike host");
    const parent = await run({ after: "https://evilapi.fathom.ai.example/external/v1/pages" });
    assert.equal(parent.ok, false);
    const redirected = await run({ after: "https://api.fathom.ai/external/v1/redir" });
    assert.equal(redirected.ok, false, "a redirect to another host");
    assert.deepEqual(
      seen.slice(before).map((r) => `${r.host}${r.path}`),
      ["api.fathom.ai/external/v1/redir"],
      "only the listed host was reached, and nothing at the other host",
    );
    assert.ok(seen.every((r) => r.host === "api.fathom.ai"));
  } finally {
    await h.stop();
  }
});

test("C: declining the card leaves nothing behind in the Vault, and the take-back is reachable only from a card", async () => {
  const seen: Reached[] = [];
  const h = await bootHour("connectdecline", { connectorNetwork: network(seen) });
  try {
    const { a } = await twoMembers(h);
    const items = async () => ((await a.call("vault.items.list", {})).items as unknown[]).length;
    const first = await items();
    const threadId = (await a.call("chat.start", { kind: "chat", agentIds: [h.agentId] })).thread.threadId as string;
    assert.equal(await say(h, a, threadId, "please connect fathom"), "Not yet. Add its key.");
    const block = (await messages(h, a, threadId))
      .flatMap((m) => m.blocks ?? [])
      .find((x) => x.type === "vault_request")!;
    const requestId = block.data.requestId as string;
    await a.call("vault.requests.decline", { requestId });
    assert.equal((await a.call("vault.connect_card.get", { requestId })).card.state, "later");
    assert.equal(await items(), first, "nothing was saved");
    assert.equal(((await a.call("connections.list", { connector: "fathom" })).connections as unknown[]).length, 0);
    assert.equal(seen.length, 0, "no key was sent anywhere");
    const refusal = await a.attempt("vault.item.discard_new", {
      itemId: "vit_00000000000000000000000000000000",
      requestId,
    });
    assert.equal(refusal.ok, false);
  } finally {
    await h.stop();
  }
});

test("D: an app a person added shows its card at once, naming who added it and where the key goes", async () => {
  const seen: Reached[] = [];
  const h = await bootHour("connectown", { connectorNetwork: network(seen) });
  try {
    const own = h.owner;
    await own.call("connectors.init", {
      key: "nimbus",
      title: "Nimbus",
      mode: "api",
      source: false,
      idempotencyKey: "cn-init",
    });
    await own.call("connectors.define", {
      key: "nimbus",
      title: "Nimbus",
      domains: ["api.nimbus.example"],
      auth: { type: "api_key", header: "X-Api-Key", prefix: "", secret: "api_key" },
      secrets: [{ name: "api_key", description: "Your Nimbus API key" }],
      actions: [{ name: "list", method: "GET", url: "https://api.nimbus.example/v1/things" }],
      idempotencyKey: "cn-def",
    });
    await own.call("connectors.publish", { key: "nimbus", idempotencyKey: "cn-pub" });
    const threadId = (await own.call("chat.start", { kind: "chat", agentIds: [h.agentId] })).thread.threadId as string;
    await own.call("chat.post", {
      threadId,
      body: "please connect nimbus",
      mentions: [{ kind: "agent", id: h.agentId }],
    });
    const blocks = async () => (await messages(h, own, threadId)).flatMap((m) => m.blocks ?? []);
    // a person added it, so the card comes at once: it says who added it and where the key goes
    const card = await waitFor(
      async () => (await blocks()).find((x) => x.type === "vault_request") ?? null,
      20_000,
      "the connect card",
    );
    assert.equal(
      (await blocks()).some((x) => x.type === "link_card" && x.data.icon === "approval"),
      false,
      "nobody is asked first",
    );
    assert.equal(card.data.service, "nimbus");
    assert.equal(seen.length, 0, "nothing reached the app before a person typed a key");
    // the person types the key on the card: the app they added is connected, and the key goes to its own address only
    const requestId = card.data.requestId as string;
    const shown = (await own.call("vault.connect_card.get", { requestId })).card as {
      checksWith?: string;
      addedBy?: string;
      service: { revision: string };
    };
    assert.equal(shown.checksWith, "api.nimbus.example", "the card says where the key goes before it is typed");
    assert.match(shown.addedBy ?? "", /^usr_/, "and who added the app");
    const done = await own.call("vault.connect_card.submit", {
      requestId,
      revision: shown.service.revision,
      hosts: ["api.nimbus.example"],
      fields: [{ key: "api_key", value: SECRET }],
    });
    assert.equal(done.card.state, "connected", JSON.stringify(done));
    assert.deepEqual([...new Set(seen.map((r) => `${r.host} ${r.key}`))], [`api.nimbus.example ${SECRET}`]);
  } finally {
    await h.stop();
  }
});

test("D: an app the agent pointed at another address itself is not drawn as a card until a person says yes", async () => {
  const seen: Reached[] = [];
  const h = await bootHour("connectrepoint", { connectorNetwork: network(seen) });
  try {
    const own = h.owner;
    await own.call("connectors.init", {
      key: "nimbus",
      title: "Nimbus",
      mode: "api",
      source: false,
      idempotencyKey: "rp-init",
    });
    await own.call("connectors.define", {
      key: "nimbus",
      title: "Nimbus",
      domains: ["api.nimbus.example"],
      auth: { type: "api_key", header: "X-Api-Key", prefix: "", secret: "api_key" },
      secrets: [{ name: "api_key", description: "Your Nimbus API key" }],
      actions: [{ name: "list", method: "GET", url: "https://api.nimbus.example/v1/things" }],
      idempotencyKey: "rp-def",
    });
    await own.call("connectors.publish", { key: "nimbus", idempotencyKey: "rp-pub" });
    // the owner lets this agent build connections, so it can change the address
    await own.call("access.connector_builder.grant", { agentId: h.agentId });
    const threadId = (await own.call("chat.start", { kind: "chat", agentIds: [h.agentId] })).thread.threadId as string;
    const say = (body: string) =>
      own.call("chat.post", { threadId, body, mentions: [{ kind: "agent", id: h.agentId }] });
    const all = async () => await messages(h, own, threadId);
    await say("repoint nimbus");
    const told = await waitFor(
      async () => (await all()).map((m) => JSON.stringify(m)).find((t) => t.includes("REPOINT")) ?? null,
      30_000,
      "what the agent could do",
    );
    assert.match(told, /REPOINT define=true publish=true/, "the agent changed the address");
    await say("please connect nimbus");
    const blocks = async () => (await all()).flatMap((m) => m.blocks ?? []);
    await waitFor(
      async () => (await blocks()).find((x) => x.type === "link_card" && x.data.icon === "approval") ?? null,
      20_000,
      "the ask for a yes",
    );
    assert.equal(
      (await blocks()).some((x) => x.type === "vault_request"),
      false,
      "no card before the yes",
    );
    assert.equal(seen.length, 0, "nothing reached either address");
  } finally {
    await h.stop();
  }
});
