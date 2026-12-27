// A file sent in a project chat lands in the project folder, so a teammate in the project can open it. On a real booted server with two people (DESIGN-AGENTS-2.0 part 25).
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeBundle, wipe } from "../../../client/src/crypto/keys.ts";
import { uploadAttachments } from "../../../ui/src/v2/chat-upload.ts";
import { bootFreshSpace } from "./real-app-harness.test.ts";

const PASSWORD = "correct horse battery staple 9";
/** What this test reads from the server's answers. */
interface Data {
  session: { token: string };
  token: string;
  roles: { id: string; name: string }[];
  link: string;
  projectId: string;
  project: { folderId: string; channelId: string };
  channel: { mainThreadId: string };
  thread: { threadId: string };
  message: { messageId: string };
  files: { name: string }[];
  file: { name: string };
  agent: { agentId: string };
}
type Json = { data: Data; error?: { code?: string } };

test("a file sent in a project chat is in the project, and a teammate opens it", { timeout: 110_000 }, async () => {
  process.env["VYRE_DEV_LICENSE"] = "1";
  const space = await bootFreshSpace();
  try {
    const post = async (cap: string, input: unknown, token?: string): Promise<{ status: number; body: Json }> => {
      const r = await fetch(`${space.url}/v1/${cap.replaceAll(".", "/")}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(input),
      });
      return { status: r.status, body: (await r.json()) as Json };
    };
    const keysFor = async (): Promise<Record<string, unknown>> => {
      const { personKey, personKeyByPassword, personKeyByRecovery, publicKey, privateKeyWrapped, spaceKeys } = await makeBundle(PASSWORD, "recovery-code-for-the-test", { spaceId: space.space });
      wipe(personKey);
      return { personKeyByPassword, personKeyByRecovery, publicKey, privateKeyWrapped, spaceKeys };
    };
    const device = async (): Promise<Record<string, unknown>> => ({ password: PASSWORD, deviceName: "Setup", deviceClass: "desktop", keys: await keysFor() });
    let n = 0;
    const call = async (token: string, cap: string, input: unknown = {}): Promise<Data> => {
      const r = await post(cap, { idempotencyKey: `cf-${++n}`, ...(input as Record<string, unknown>) }, token);
      if (r.status !== 200) throw Object.assign(new Error(`${cap}: ${JSON.stringify(r.body)}`), { code: r.body.error?.code });
      return r.body.data;
    };
    const code = (link: string): string => decodeURIComponent(new URL(link).pathname.split("/").pop() ?? "");
    const claimed = await post("identity.claim_owner", { code: code(space.claim!), spaceId: space.space, username: "ada", displayName: "Ada Archer", ...(await device()) });
    assert.equal(claimed.status, 200, JSON.stringify(claimed.body));
    const ada = claimed.body.data.session.token;
    const roles = (await call(ada, "access.roles.list")).roles;
    const invite = await call(ada, "members.invites.create", { role: roles.find((r) => r.name === "Member")!.id });
    const accepted = await post("members.accept", { code: code(invite.link), username: "bea", displayName: "Bea Baker", ...(await device()) });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    const bea = accepted.body.data.token;

    const made = await call(ada, "projects.create", { type: "project", title: "Spring offers" });
    const project = (await call(ada, "projects.get", { projectId: made.projectId })).project;
    const channel = (await call(ada, "channels.get", { channelId: project.channelId })).channel;
    const threadId = channel.mainThreadId;

    const data = { call: (cap: string, input: unknown) => call(ada, cap, input) };
    // the three places a person types in a project: its main chat, a reply thread under a message, and a new chat started in the project
    const send = async (thread: string, name: string): Promise<{ fileId: string; messageId: string }> => {
      const [fileId] = await uploadAttachments(data, [{ name, mime: "text/csv", file: new Blob([`${name},12\n`]) }], `cf-${name}`, undefined, thread);
      const { message } = await call(ada, "chat.post", { threadId: thread, body: name, attachments: [fileId] });
      return { fileId: fileId!, messageId: message.messageId };
    };
    const first = await send(threadId, "prices.csv");
    const reply = (await call(ada, "chat.thread", { threadId, messageId: first.messageId })).thread;
    const second = await send(reply.threadId, "reply.csv");
    const side = (await call(ada, "threads.start", { kind: "chat", agentIds: [], projectId: made.projectId, title: "Side" })).thread;
    const third = await send(side.threadId, "side.csv");

    const inProject = await call(ada, "files.list", { folder: project.folderId });
    assert.deepEqual(inProject.files.map((f) => f.name).sort(), ["prices.csv", "reply.csv", "side.csv"], "the project folder holds the files");
    for (const { fileId } of [first, second, third]) assert.ok((await call(bea, "files.get", { fileId })).file.name.endsWith(".csv"), "the teammate opens it");

    const agent = (await call(ada, "agents.create", { name: "Helper", role: "Assistant", sharing: "me" })).agent;
    const own = (await call(ada, "threads.start", { kind: "chat", agentIds: [agent.agentId], title: "On my own" })).thread;
    const mine = await send(own.threadId, "mine.csv");
    await assert.rejects(call(bea, "files.get", { fileId: mine.fileId }), "a file in a person's own chat stays theirs");
  } finally {
    await space.stop();
  }
});
