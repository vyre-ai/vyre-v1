// Vyre renews a Codex sign-in itself. On a booted daemon with the real engine, the real CLI driver, the real sandbox and the real Vault, the person signs in to ChatGPT (the provider's endpoints stubbed
// on the network seam) with a pass that is about to run out, and chats with an agent on that account. The turn must start on a renewed pass with no renewing key in the agent's folder, the Vault item's
// history must say the sign-in was refreshed, nothing the CLI writes over its file may reach the Vault (in a turn, across a stop, or left by a crash), and no token may be in an answer, a log line or a
// row in the clear. The CLI is a stand-in (host/tests/fixtures/fake-cli-driver/fake-signin-cli.mjs) that rewrites its auth.json when told to.
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bootCore } from "../fixtures/seed/core/index.ts";
import { fakePlatform } from "../host/src/platform/index.ts";
import type { FetchFn } from "../host/src/platform/probes.ts";
import { loadConfig } from "../host/src/daemon/config.ts";
import { CODE_ROOT, startDaemon } from "../host/src/daemon/daemon.ts";
import { boundValues } from "../modules/terminal/projections.ts";
import { placeholderFor } from "../sandbox/src/egress-secrets.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import type { SeamFetch } from "../host/src/seams/ports.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const SIGNIN_CLI = fileURLToPath(
  new URL("../host/tests/fixtures/fake-cli-driver/fake-signin-cli.mjs", import.meta.url),
);
const caddyFetch: FetchFn = () =>
  Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: () => Promise.resolve('{"apps":{"http":{}}}'),
  });
const REFRESH = "codex-refresh-SIGNEDIN-0123456789abcdef"; // secret-scan: fake
const RENEWED = "codex-refresh-RENEWED-0123456789abcdef"; // secret-scan: fake
const jwt = (claims: Record<string, unknown>, sig = "sig"): string =>
  `${Buffer.from('{"alg":"none"}').toString("base64url")}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.${sig}`;
const pass = (seconds: number, sig: string): string => jwt({ exp: Math.floor(Date.now() / 1000) + seconds }, sig);
/** The pass the sign-in gives has an hour left, so the first turn renews it; the renewed one lasts ten days. */
const ACCESS = pass(3_600, "sigOLD1");
const NEW = pass(10 * 86_400, "sigNEW2");
const ID_TOKEN = jwt({
  email: "dana@example.com",
  sub: "auth0|dana",
  "https://api.openai.com/auth": { chatgpt_account_id: "acct-dana", chatgpt_user_id: "user-dana" },
});
const digest = (t: string): string => `${t.length}:${t.slice(-4)}`;
/** What the CLI's file holds in place of a pass: a stand-in the network edge swaps back (modules/engine/signin-standin.ts). The pass itself never reaches the agent's folder. */
const standIn = placeholderFor;

function seededDir(): string {
  const core = bootCore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-signin-refresh-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  return dir;
}

test(
  "Vyre renews a Codex sign-in that is running out before the turn: the CLI never holds the renewing key, and what it writes over its file never reaches the Vault",
  { timeout: 150_000 },
  async () => {
    const said: string[] = [];
    let approved = false;
    const renewals: string[] = [];
    const seamFetch: SeamFetch = async (url, init) => {
      const reply = (status: number, json: unknown) => ({
        status,
        text: async () => JSON.stringify(json),
        arrayBuffer: async () => new ArrayBuffer(0),
      });
      if (url === "https://auth.openai.com/api/accounts/deviceauth/usercode")
        return reply(200, { device_auth_id: "dev_refresh", user_code: "LIVE-5678", interval: "2" });
      if (url === "https://auth.openai.com/api/accounts/deviceauth/token")
        return approved
          ? reply(200, { authorization_code: "AC-refresh", code_challenge: "c", code_verifier: "V-refresh" })
          : reply(403, { error: "pending" });
      if (url === "https://auth.openai.com/oauth/token") {
        const body = String((init as { body?: unknown } | undefined)?.body ?? "");
        if (!/grant_type"?[=:]"?refresh_token/.test(body)) return reply(200, { id_token: ID_TOKEN, access_token: ACCESS, refresh_token: REFRESH });
        renewals.push((JSON.parse(body) as { refresh_token: string }).refresh_token);
        return reply(200, { access_token: NEW, refresh_token: RENEWED });
      }
      return reply(404, {});
    };
    const dir = seededDir();
    const boot = (): Promise<Daemon> => startDaemon({
      config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.2.3"),
      codeRoot: CODE_ROOT,
      platform: fakePlatform({
        os: "linux",
        hostname: "signin-refresh",
        free: 80e9,
        commands: {
          [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
          "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
          "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
        },
      }),
      fetch: caddyFetch,
      seams: { fetch: seamFetch },
      intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000, sweep: 500 },
      engineCli: {
        command: { codex: [process.execPath, SIGNIN_CLI, "codex"] },
        programRead: [path.dirname(SIGNIN_CLI)],
      } as never,
    });
    let d = await boot();
    const call = async (cap: string, input: unknown): Promise<{ status: number; data: Any }> => {
      const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(20_000),
      });
      const text = await r.text();
      said.push(text);
      const body = JSON.parse(text) as { data?: unknown };
      return { status: r.status, data: body.data ?? body };
    };
    const ok = async (cap: string, input: unknown): Promise<Any> => {
      const r = await call(cap, input);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
      return r.data;
    };
    const log = (all = true): string => {
      d.sink.flush();
      return JSON.stringify(
        new DatabaseSync(d.paths.logs, { readOnly: true })
          .prepare(
            `SELECT level, place, msg, attrs FROM logs ${all ? "" : "WHERE level >= 20 AND msg != 'invoke' "}ORDER BY id DESC LIMIT 400`,
          )
          .all(),
      );
    };
    const until = async <T>(f: () => Promise<T | null>, why: () => string, ms = 40_000): Promise<T> => {
      const end = Date.now() + ms;
      for (;;) {
        await d.hooks?.pump?.();
        const v = await f();
        if (v !== null) return v;
        if (Date.now() > end) throw new Error(why());
        await new Promise((r) => setTimeout(r, 250));
      }
    };
    const openVault = async (): Promise<void> => {
      const unlock = await fetch(`${d.url}/local/vault/key/unlock`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` },
        body: JSON.stringify({ key: Buffer.alloc(32, 5).toString("base64") }),
      });
      assert.equal(unlock.status, 204);
    };
    try {
      await openVault();

      // ---- sign in to ChatGPT through Codex's device sign-in
      const started = await ok("providers.subscription_start", { providerKey: "codex", idempotencyKey: "sr-codex" });
      approved = true;
      await new Promise((r) => setTimeout(r, 2_200));
      const provider = (await ok("providers.subscription_complete", { flowId: started.flowId })).provider;
      assert.deepEqual([provider.providerKey, provider.scope, provider.state], ["codex", "mine", "ok"]);
      const item = ((await ok("vault.items.list", {})).items as Any[]).find((i) => i.kind === "ai_subscription")!;

      // ---- a chat on that account
      const agentId = (
        await ok("agents.create", { name: "Coder", role: "You write code.", idempotencyKey: "sr-agent" })
      ).agent.agentId as string;
      const threadId = (await ok("chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: "sr-chat" })).thread
        .threadId as string;
      await ok("providers.set_space_use", { idempotencyKey: "sr-space", providerId: provider.id, allow: true });
      await ok("threads.agent.configure", {
        threadId,
        agentId,
        model: "gpt-5-codex",
        provider: "openai",
        accountRef: item.handle,
      });
      let n = 0;
      const ask = async (body: string): Promise<string> => {
        const before = ((await ok("chat.messages.list", { threadId })).messages as Any[]).length;
        await ok("chat.post", {
          threadId,
          body,
          mentions: [{ kind: "agent", id: agentId }],
          idempotencyKey: `sr-post-${++n}`,
        });
        let seen: unknown = null;
        return until(
          async () => {
            const all = ((await ok("chat.messages.list", { threadId })).messages as Any[]).slice(before);
            seen = all.map((x) => ({
              author: x.author,
              body: String(x.body ?? "").slice(0, 200),
              blocks: (x.blocks ?? []).map((b: Any) => b.type),
            }));
            const m = all.find((x) => x.author?.kind === "agent" && (x.body ?? "") !== "");
            return m ? String(m.body) : null;
          },
          () => `no reply to "${body.slice(0, 20)}": ${JSON.stringify(seen)} ${log(false).slice(0, 4000)}`,
        );
      };
      // This test is about the CLI's refreshed sign-in. Memory's learning pass also runs a one-shot on this account after a turn, and this stand-in CLI acts on words in its prompt ("authrefresh r1" from the chat), so the pass would
      // refresh the token a second time. The Space's own setting turns the pass off for the test (memory.learn_daily_passes, the daily cap on model passes); learning has its own tests.
      await ok("settings.set_space", { key: "memory.learn_daily_passes", value: 0 });
      const refreshedLine = async (): Promise<Any[]> =>
        ((await ok("vault.item.history", { itemId: item.id })).entries as Any[]).filter(
          (e) => e.detail === "Codex refreshed its sign-in",
        );

      // ---- turn 1: the pass has an hour left, so it is renewed before the CLI starts
      assert.deepEqual(renewals, [], "signing in renews nothing");
      assert.match(await ask("authcheck"), new RegExp(`codex signed in as ${digest(standIn(NEW))} mode 600`), "the first turn runs on the renewed pass");
      assert.deepEqual(renewals, [REFRESH], "renewed once, with the Vault's key");
      const lines = await refreshedLine();
      assert.equal(lines.length, 1, "and saved before the turn used it");
      assert.equal(lines[0].field, "credentials");
      assert.match(await ask("authkey"), /codex renewing key none/);
      // the person's own sign-in goes into no website, and sharing it says no rather than leaving a grant that does nothing
      const filled = await call("vault.fill", { handle: item.handle, target: { kind: "container_env", ref: "site/OPENAI" } });
      assert.ok(filled.status !== 200 && /never put into a website/.test(JSON.stringify(filled.data)), `fill: ${filled.status} ${JSON.stringify(filled.data).slice(0, 300)}`);
      const shared = await call("access.share", { resource: { type: "vault_item", id: item.id }, subject: { kind: "agent", id: agentId }, level: "use", idempotencyKey: "sr-share" });
      assert.ok(shared.status !== 200 && /is private/.test(JSON.stringify(shared.data)), `share: ${shared.status} ${JSON.stringify(shared.data).slice(0, 300)}`);
      // an agent's command asks for the sign-in by its short name too, without naming a field: the same file, and never the renewing key
      for (const handle of [item.handle, `${item.handle}.credentials`]) {
        const got = (await boundValues()!.lookup(handle, { agentId: "step", asker: "usr_olivia", where: "computer" } as Any)) as Any;
        assert.equal(got.kind, "value", `${handle}: ${JSON.stringify(got)}`);
        assert.ok(got.value.includes(NEW), `${handle} hands the pass`);
        assert.ok(!got.value.includes(RENEWED) && !got.value.includes(REFRESH), `${handle} hands no renewing key`);
      }

      // ---- turn 2: the CLI writes its own newer file, and it is not taken
      assert.match(await ask("authrefresh r1"), /codex refreshed to /);
      assert.match(await ask("authcheck"), new RegExp(`codex signed in as ${digest(standIn(NEW))} mode 600`), "the next turn starts from the Vault, not from what the CLI wrote");
      const rows = ((await ok("providers.list", {})).providers as Any[]).filter((p) => p.providerKey === "codex");
      assert.deepEqual(
        rows.map((p) => [p.id, p.handle, p.state]),
        [[provider.id, item.handle, "ok"]],
        "one row, the same handle, still working",
      );
      assert.equal((await refreshedLine()).length, 1);
      assert.equal(renewals.length, 1, "a pass with days left is not renewed again");

      // ---- a turn still running when the daemon stops: its CLI refreshed, the stop ends it, and the refresh is saved before the databases close
      const authFile = (): string | null =>
        fs
          .readdirSync(dir, { recursive: true })
          .map(String)
          .find((p) => p.endsWith(path.join(".codex", "auth.json"))) ?? null;
      const before = Number(
        (
          new DatabaseSync(path.join(dir, "modules.db"), { readOnly: true })
            .prepare(`SELECT "rev" FROM vault_secret WHERE "itemId" = ?`)
            .get(item.id) as Any
        ).rev,
      );
      await ok("chat.post", {
        threadId,
        body: "authhang r2",
        mentions: [{ kind: "agent", id: agentId }],
        idempotencyKey: "sr-post-hang",
      });
      await until(
        async () => {
          const f = authFile();
          if (f === null) return null;
          try {
            return (JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as Any).tokens.access_token === `${standIn(NEW)}-r2`
              ? true
              : null;
          } catch {
            return null;
          }
        },
        () => `the hanging turn never refreshed: ${log(false).slice(0, 3000)}`,
      );
      const logs = log();
      await d.stop();
      const after = new DatabaseSync(path.join(dir, "modules.db"), { readOnly: true });
      const saved = after
        .prepare(`SELECT "detail" FROM vault_history WHERE "itemId" = ? AND "detail" = ?`)
        .all(item.id, "Codex refreshed its sign-in") as Any[];
      const rev = Number((after.prepare(`SELECT "rev" FROM vault_secret WHERE "itemId" = ?`).get(item.id) as Any).rev);
      after.close();
      const afterLog = (): string =>
        JSON.stringify(
          new DatabaseSync(d.paths.logs, { readOnly: true })
            .prepare(
              "SELECT level, place, msg, attrs FROM logs WHERE msg LIKE '%sign-in%' OR msg LIKE '%signin%' OR place = 'engine' OR level >= 40 ORDER BY id DESC LIMIT 60",
            )
            .all(),
        );
      assert.equal(
        saved.length,
        1,
        `nothing the stopped turn wrote is in the item's history: ${afterLog().slice(0, 4000)}`,
      );
      assert.equal(rev, before, "and its sealed value was not written");
      assert.equal(authFile(), null, "the stopped turn's files are gone too");

      // ---- no token in the clear anywhere a person, a log or a row could show it
      const db = new DatabaseSync(path.join(dir, "modules.db"), { readOnly: true });
      const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Any[]).map((t) =>
        String(t.name),
      );
      const dump = tables.map((t) => JSON.stringify(db.prepare(`SELECT * FROM "${t}"`).all())).join("\n");
      db.close();
      for (const secret of [ACCESS, REFRESH, NEW, RENEWED, `rt-${NEW}`, `${NEW}-r2`]) {
        assert.equal(said.join("\n").includes(secret), false, "no answer carried a token");
        assert.equal(logs.includes(secret), false, "no log line carried a token");
        assert.equal(dump.includes(secret), false, "no module row holds a token in the clear");
      }

      // ---- a crash leaves the file on the disk, rewritten by the CLI: the next start clears it and saves nothing
      const home = fs
        .readdirSync(dir, { recursive: true })
        .map(String)
        .find((p) => p.endsWith(path.join("home", ".codex")))!;
      const file = path.join(dir, home, "auth.json");
      const CRASHED = `${NEW}-crash`;
      const refreshed = {
        OPENAI_API_KEY: null,
        tokens: { id_token: ID_TOKEN, access_token: CRASHED, refresh_token: `rt-${CRASHED}`, account_id: "acct-dana" },
        last_refresh: new Date(Date.now() + 60_000).toISOString(),
      };
      fs.writeFileSync(file, JSON.stringify(refreshed), { mode: 0o600 });
      // and the list that a turn writes before the file, naming the sign-in it belongs to
      const vault = new DatabaseSync(path.join(dir, "modules.db"), { readOnly: true });
      const { no } = vault.prepare(`SELECT "no" FROM vault_signin_no`).get() as { no: string };
      vault.close();
      fs.writeFileSync(path.join(dir, path.dirname(path.dirname(home)), "signin-files.json"), JSON.stringify({ ".codex/auth.json": no }), { mode: 0o600 });
      d = await boot();
      await openVault();
      await until(
        async () => (fs.existsSync(file) ? null : true),
        () => `the left file is still there: ${log(false).slice(0, 3000)}`,
      );
      // the message the stop cut off is run again first
      await until(
        async () => (((await ok("chat.messages.list", { threadId })).messages as Any[]).some((x) => x.body === "codex ran again") ? true : null),
        () => `the cut-off message was not run again: ${log(false).slice(0, 3000)}`,
      );
      assert.equal((await refreshedLine()).length, 1, "nothing was saved from the left file or from that run");
      assert.match(await ask("authcheck"), new RegExp(`codex signed in as ${digest(standIn(NEW))} mode 600`), "and the next turn runs on the Vault's pass");
      assert.equal(log().includes(CRASHED), false);
    } finally {
      await d.stop().catch(() => undefined);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);
