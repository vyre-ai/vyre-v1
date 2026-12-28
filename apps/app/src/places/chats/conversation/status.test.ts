// @tsx  (the Details test renders the block view, a .tsx module)
// A turn that ended without a reply is a plain sentence with one action, never a card named after its internal status.
import test from "node:test";
import assert from "node:assert/strict";
import { KNOWN_CODES, installProgram, isTurnStatus, statusView, withoutAnswered, wordsFor } from "./status.ts";
import { FAILURE_WORDS } from "../../../../../../lib/words/failure.ts";

const block = (data: Record<string, unknown>) =>
  ({ id: "b1", type: "turn_status", v: 1, state: "done", data, traceId: "t" }) as never;

test("a turn_status block is recognised so it is never drawn as a card", () => {
  assert.equal(isTurnStatus({ type: "turn_status" }), true);
  assert.equal(isTurnStatus({ type: "step" }), false);
});

test("no account: a plain sentence and Connect your AI, nothing internal in the text", () => {
  const v = statusView(block({ state: "failed", turnId: "trn_1", code: "no_account" }));
  assert.equal(v.kind, "error");
  if (v.kind !== "error") return;
  const d = v.block.data as { message: string; next: Array<{ key: string; label: string }>; retryable: boolean };
  assert.equal(v.block.type, "error");
  assert.equal(d.message, "Connect your AI to get replies.");
  assert.deepEqual(d.next, [{ key: "connect_ai", label: "Connect your AI" }]);
  assert.equal(d.retryable, true, "Try again is on the no-AI card (G67)");
  assert.ok(!/turn.?status|no_account/i.test(JSON.stringify([d.message])));
});

test("an unknown failure is a plain sentence with Retry on its turn; a timeout says so", () => {
  const other = statusView(block({ state: "failed", turnId: "trn_2", code: "engine_error" }));
  assert.equal(
    other.kind === "error" && (other.block.data as { message: string }).message,
    "That reply did not finish.",
  );
  assert.equal(other.kind === "error" && (other.block.data as { retryable: boolean; turnId: string }).turnId, "trn_2");
  const late = statusView(block({ state: "failed", turnId: "trn_3", code: "turn_timeout" }));
  assert.equal(
    late.kind === "error" && (late.block.data as { message: string }).message,
    "That took too long, so it was stopped.",
  );
});

test("stopped and parked turns are quiet lines", () => {
  // never a bare "Stopped." (owner, 4 Nov 2026): the line says why, and says so when no reason was kept (l-crews stoppedWords)
  assert.deepEqual(statusView(block({ state: "cancelled", turnId: "x" })), {
    kind: "note",
    id: "b1",
    text: "Stopped, and no reason was recorded. Send it again.",
  });
  assert.deepEqual(statusView(block({ state: "cancelled", turnId: "x", reason: "stop" })), {
    kind: "note",
    id: "b1",
    text: "Stopped. The steps so far are kept.",
  });
  assert.deepEqual(statusView(block({ state: "waiting", turnId: "x" })), {
    kind: "note",
    id: "b1",
    text: "Waiting for your approval.",
  });
  assert.deepEqual(
    statusView(block({ state: "waiting", turnId: "x", taskId: "tsk_1" })),
    { kind: "approval", id: "b1", taskId: "tsk_1" },
    "a hold with its task is answered in the chat",
  );
});

const errorOf = (data: Record<string, unknown>) => {
  const v = statusView(block(data));
  assert.equal(v.kind, "error");
  return (
    v as {
      block: {
        data: { message: string; cause?: string; next: Array<{ key: string; label: string }>; retryable: boolean };
      };
    }
  ).block.data;
};

test("an engine that is not installed names itself and offers one Install button (no command), and a way to connect another account", () => {
  const d = errorOf({ state: "failed", turnId: "t", code: "engine.cli_missing", program: "codex" });
  assert.equal(d.message, "Codex is not installed here.");
  assert.equal(d.cause, "Vyre can set it up for you.");
  assert.deepEqual(d.next, [
    { key: "install:codex", label: "Install Codex" },
    { key: "connect_ai", label: "Connect an account" },
  ]);
  assert.equal(d.retryable, false, "Install is the one way to try again: no second Retry beside it");
  assert.ok(!/npm|install -g|terminal/i.test(JSON.stringify(d)), "no command is shown");
  assert.equal(installProgram("install:codex"), "codex");
  assert.equal(installProgram("install:claude"), "claude");
  assert.equal(installProgram("install:grok"), "grok", "Grok installs the same way");
  assert.equal(installProgram("install:toString"), undefined);
  assert.equal(installProgram("connect_ai"), undefined);
  const unnamed = errorOf({ state: "failed", turnId: "t", code: "engine.cli_missing" });
  assert.deepEqual(
    unnamed.next,
    [{ key: "connect_ai", label: "Connect an account" }],
    "no program, nothing to install",
  );
  assert.ok(!/execvp|sandbox-exec/.test(JSON.stringify([d, unnamed])));
});

test("an install that did not finish says why in a plain line and keeps the Install button; an engine with no build for this computer offers another account only", () => {
  const offline = errorOf({
    state: "failed",
    turnId: "t",
    code: "engine.cli_missing",
    program: "grok",
    setup: "offline",
  });
  assert.equal(offline.message, "Grok could not be set up here.");
  assert.equal(offline.cause, "This computer could not reach the download. Check the connection, then try again.");
  assert.deepEqual(offline.next[0], { key: "install:grok", label: "Install Grok" });
  assert.equal(
    errorOf({ state: "failed", turnId: "t", code: "engine.cli_missing", program: "claude", setup: "checksum" }).cause,
    "The download did not match the expected file, so it was not used.",
  );
  assert.equal(
    errorOf({ state: "failed", turnId: "t", code: "engine.cli_missing", program: "claude", setup: "disk" }).cause,
    "It could not be saved on this computer. Free some space, then try again.",
  );
  assert.equal(
    errorOf({ state: "failed", turnId: "t", code: "engine.cli_missing", program: "claude", setup: "failed" }).cause,
    "The setup did not finish.",
  );
  const unsupported = errorOf({
    state: "failed",
    turnId: "t",
    code: "engine.cli_missing",
    program: "codex",
    setup: "unsupported",
  });
  assert.equal(unsupported.message, "Codex cannot run on this computer.");
  assert.deepEqual(unsupported.next, [{ key: "connect_ai", label: "Connect an account" }]);
});

test("a Vault key that is not on the server says what is missing and offers no unlock; an unreadable Vault gives the reason the Vault gave", () => {
  const locked = errorOf({ state: "failed", turnId: "t", code: "engine.vault_locked" });
  assert.equal(locked.message, "Your Vault key is not on this server.");
  assert.match(locked.cause ?? "", /signed in on a device/);
  assert.deepEqual(locked.next, []);
  assert.equal(locked.retryable, true);
  const unreadable = errorOf({
    state: "failed",
    turnId: "t",
    code: "engine.vault_unreadable",
    reason: "provider.unavailable",
  });
  assert.equal(unreadable.message, "Your Vault could not be read just now.");
  assert.equal(unreadable.cause, "The Vault answered: provider.unavailable.");
  assert.equal(unreadable.retryable, true);
});

test("a line the engine added to the chat reads as a quiet note", () => {
  assert.deepEqual(statusView(block({ state: "note", text: "Codex is not installed here, so Claude answered." })), {
    kind: "note",
    id: "b1",
    text: "Codex is not installed here, so Claude answered.",
  });
});

const msg = (id: string, kind: "agent" | "person", authorId: string, body: string, blocks: unknown[] = []) =>
  ({ messageId: id, author: { kind, id: authorId }, body, blocks }) as never;
const failed = (id: string, agent = "agt_a") =>
  msg(id, "agent", agent, "", [
    {
      id: `b_${id}`,
      type: "turn_status",
      v: 1,
      data: { state: "failed", turnId: `trn_${id}`, code: "engine.cli_error" },
    },
  ]);

test("a failure the same agent has answered leaves; a newer failure replaces it; a failure someone talked past stays", () => {
  const ids = (l: readonly { messageId: string }[]) => l.map((m) => m.messageId);
  const reply = msg("reply", "agent", "agt_a", "Rivers carry water.");
  assert.deepEqual(
    ids(withoutAnswered([msg("ask", "person", "usr_a", "Hi"), failed("f1"), reply] as never)),
    ["ask", "reply"],
    "the retry worked: the card has left and the reply stands alone",
  );
  assert.deepEqual(
    ids(withoutAnswered([msg("ask", "person", "usr_a", "Hi"), failed("f1"), failed("f2")] as never)),
    ["ask", "f2"],
    "the retry failed too: one card",
  );
  assert.deepEqual(ids(withoutAnswered([failed("f1"), msg("next", "person", "usr_a", "Never mind"), reply] as never)), [
    "f1",
    "next",
    "reply",
  ]);
  assert.deepEqual(
    ids(withoutAnswered([failed("f1"), msg("other", "agent", "agt_b", "Me too")] as never)),
    ["f1", "other"],
    "another agent's reply answers nothing",
  );
  const kept = msg("kept", "agent", "agt_a", "The words", [
    { id: "b", type: "turn_status", v: 1, data: { state: "failed", turnId: "t", code: "engine.post_failed" } },
  ]);
  assert.deepEqual(
    ids(withoutAnswered([kept, reply] as never)),
    ["kept", "reply"],
    "a failure that kept the reply's words is not dropped",
  );
  const none = [reply] as never;
  assert.equal(withoutAnswered(none), none, "nothing to drop: the same array");
});

test("Details has something real before the turn is read", () => {
  const v = statusView({
    id: "b",
    type: "turn_status",
    v: 1,
    traceId: "",
    data: { state: "failed", turnId: "trn_1", code: "engine.cli_error" },
  } as never);
  assert.ok(v.kind === "error");
  assert.deepEqual((v.block.data as { steps: unknown }).steps, [
    ["Code", "engine.cli_error"],
    ["Reply", "trn_1"],
  ]);
});

// Every code a turn can fail with, read from the code that raises it, has words that say what happened: its own, or its family's (sandbox, provider). "That reply did not finish." is only for an
// error Vyre has no code for. A new code without words fails here, so the live rc.14 report (a generic line for a known code) cannot come back.
test("every code a turn can fail with says what happened", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { wordsFor } = await import("./status.ts");
  const repo = path.resolve(import.meta.dirname, "../../../../../..");
  const roots = [
    "agent/src/drivers",
    "agent/src/turn-engine",
    "agent/src/pool",
    "sandbox/src",
    "modules/engine/session.ts",
    "modules/engine/sandbox.ts",
    "modules/engine/mcp-bridge.ts",
    "modules/engine/runnable-account.ts",
    "modules/engine/sandbox-default.ts",
    "host/src/seams/engine-session.ts",
  ];
  const files = (r: string): string[] => {
    const at = path.join(repo, r);
    if (r.endsWith(".ts")) return [at];
    return (fs.readdirSync(at, { recursive: true }) as string[])
      .filter((f) => f.endsWith(".ts") && !f.includes(".test.") && !f.split(path.sep).includes("tests"))
      .map((f) => path.join(at, f));
  };
  const raised =
    /(?:(?:DriverError|SandboxError|LaunchError|coded)\(\s*|code:\s*|return\s+|\?\s*|:\s*)"((?:engine|provider|sandbox)\.[a-z_]+)"/g;
  const codes = new Set<string>();
  for (const r of roots)
    for (const f of files(r)) for (const m of fs.readFileSync(f, "utf8").matchAll(raised)) codes.add(m[1]!);
  assert.ok(
    codes.has("sandbox.unavailable") && codes.has("engine.cli_missing") && codes.has("provider.auth_failed"),
    "the scan finds the codes it should",
  );
  const generic = [...codes].filter((c) => wordsFor(c).message === "That reply did not finish.");
  assert.deepEqual(generic, [], `codes with no words: ${generic.join(", ")}`);
});

test("sandbox.unavailable says the engine cannot run safely here and offers an API key", () => {
  const v = statusView(block({ state: "failed", turnId: "trn_9", code: "sandbox.unavailable" }));
  assert.equal(v.kind, "error");
  if (v.kind !== "error") return;
  const d = v.block.data as {
    message: string;
    cause?: string;
    next: Array<{ key: string; label: string }>;
    retryable: boolean;
  };
  assert.equal(d.message, "This engine cannot run safely on this computer yet.");
  assert.match(d.cause ?? "", /sandbox/);
  assert.deepEqual(d.next, [{ key: "connect_ai", label: "Use an API key" }]);
  assert.equal(d.retryable, false);
});

test("the chat line for a locked sign-in carries Unlock: it opens the same sheet as the banner", async () => {
  const { statusView } = await import("./status.ts");
  const v = statusView({
    id: "b1",
    type: "turn_status",
    v: 1,
    data: { state: "key_locked", text: "Your sign-ins are locked on this server, so the Space AI key answered." },
  } as never);
  assert.deepEqual(v, {
    kind: "wait",
    id: "b1",
    text: "Your sign-ins are locked on this server, so the Space AI key answered.",
    action: { key: "unlock_vault", label: "Unlock" },
  });
});

test("no model works: one plain card that says what to do, with Open AI accounts and no code in the words", () => {
  const w = wordsFor("engine.no_model_works");
  assert.equal(w.message, "None of your AI accounts can answer right now.");
  assert.deepEqual(w.next, [{ key: "connect_ai", label: "Open AI accounts" }]);
  assert.doesNotMatch(`${w.message} ${w.cause ?? ""}`, /engine\.|--/);
});

test("Details: Reason is one plain sentence and the provider's raw words sit in their own row, never as the Reason", async () => {
  const { turnDetail } = await import("./actions.ts");
  const raw = '{"message":"`model` must be a non-empty string","type":"invalid_request_error","param":"model"}';
  const data = {
    call: async () => ({
      what: {
        turn: {
          startedAt: 1,
          endedAt: 3001,
          model: "",
          error: { code: "provider.bad_request", message: raw },
          traceId: "t".repeat(32),
          ranOn: [],
        },
        machine: "device",
        denials: [],
        paid: "My OpenAI",
      },
    }),
  } as never;
  const rows = await turnDetail(data, "trn_1");
  assert.deepEqual(
    rows.find((r) => r[0] === "Reason"),
    ["Reason", "Your AI provider refused this request."],
  );
  assert.deepEqual(
    rows.find((r) => r[0] === "Provider said"),
    ["Provider said", raw],
  );
  const odd = await turnDetail(
    {
      call: async () => ({
        what: {
          turn: { startedAt: 1, model: "", error: { code: "x.unknown", message: '{"a":1}' }, traceId: "t".repeat(32) },
          machine: "device",
          denials: [],
        },
      }),
    } as never,
    "trn_2",
  );
  assert.ok(
    !/^\s*\{/.test(String(odd.find((r) => r[0] === "Reason")?.[1])),
    "a code with no words of its own never shows raw JSON as the Reason",
  );
});

test("the line for a reply ended for an update carries Continue, for the turn that was stopped; without a turn it is a quiet note", async () => {
  const { statusView } = await import("./status.ts");
  const text = "Stopped for an update. Your message is kept.";
  assert.deepEqual(
    statusView({
      id: "b1",
      type: "turn_status",
      v: 1,
      data: { state: "stopped_for_update", text, turnId: "trn_9" },
    } as never),
    { kind: "wait", id: "b1", text, action: { key: "continue_turn:trn_9", label: "Continue" } },
  );
  assert.deepEqual(
    statusView({ id: "b2", type: "turn_status", v: 1, data: { state: "stopped_for_update", text } } as never),
    { kind: "note", id: "b2", text },
  );
});

test("an engine failure never stands alone: a missing sign-in, an engine that cannot run here, a crash with its exit code", () => {
  const data = (
    b: ReturnType<typeof statusView>,
  ): { message: string; cause?: string; next?: Array<{ label: string }> } =>
    (b as { block: { data: never } }).block.data;
  const miss = data(statusView(block({ state: "failed", turnId: "t", code: "engine.signin_missing" })));
  assert.match(miss.message, /sign-in/);
  assert.equal(miss.next?.[0]?.label, "Sign in again");
  const unusable = data(statusView(block({ state: "failed", turnId: "t", code: "engine.cli_unusable" })));
  assert.match(unusable.cause ?? "", /not installed here|not signed in here|not connected/);
  const crash = data(statusView(block({ state: "failed", turnId: "t", code: "engine.cli_error", exit: "137" })));
  assert.match(crash.cause ?? "", /stopped with an error\. Try again/);
  assert.ok(!/137/.test(crash.cause ?? ""), "the exit code is for Details, not the card (G41)");
  const bare = data(statusView(block({ state: "failed", turnId: "t", code: "engine.cli_error" })));
  assert.ok((bare.cause ?? "").length > 0, "no reason: still says what to do, and Details holds the code");
  assert.ok(!/^The engine stopped with an error before it replied\.$/.test(crash.message));
});

test("a missing sign-in's button names the account it opens", () => {
  const v = statusView(
    block({ state: "failed", turnId: "t", code: "engine.signin_missing", account: "Claude_Code" }),
  ) as { block: { data: { next: Array<{ key: string; label: string }> } } };
  assert.deepEqual(v.block.data.next, [{ key: "sign_in:Claude_Code", label: "Sign in again" }]);
});

test("a refused key names the account and offers Replace the key at that account, with Try again after the repair", () => {
  const v = statusView(
    block({
      state: "failed",
      turnId: "t",
      code: "provider.auth_failed",
      account: "Claude_Anthropic",
      accountKind: "api_key",
      accountName: "Claude Work key",
      providerId: "prv_key1",
      retryable: false,
    }),
  ) as { block: { data: { message: string; next: Array<{ key: string; label: string }>; retryable: boolean } } };
  assert.equal(v.block.data.message, "The key of Claude Work key was refused.");
  assert.deepEqual(v.block.data.next, [{ key: "replace_key:prv_key1", label: "Replace the key" }]);
  assert.equal(v.block.data.retryable, true);
});

test("an expired sign-in names the account and offers Sign in again at that account, with Try again after the repair", () => {
  const v = statusView(
    block({
      state: "failed",
      turnId: "t",
      code: "engine.signin_missing",
      account: "Claude_Pro",
      accountKind: "subscription",
      accountName: "Claude Pro",
      providerId: "prv_sub1",
      retryable: false,
    }),
  ) as { block: { data: { message: string; next: Array<{ key: string; label: string }>; retryable: boolean } } };
  assert.equal(v.block.data.message, "The sign-in of Claude Pro expired.");
  assert.deepEqual(v.block.data.next, [{ key: "sign_in:prv_sub1", label: "Sign in again" }]);
  assert.equal(v.block.data.retryable, true);
});

test("an engine that cannot run here says why in the connect card's own words, and a sign-in names its account", () => {
  const data = (b: ReturnType<typeof statusView>): { message: string; next?: Array<{ key: string; label: string }> } =>
    (b as { block: { data: never } }).block.data;
  const missing = data(
    statusView(block({ state: "failed", turnId: "t", code: "engine.cli_unusable", cli: "codex", cliMissing: true })),
  );
  assert.equal(missing.message, "Codex is not installed on this computer. Install it, or pick another AI.");
  assert.deepEqual(
    missing.next?.map((n) => n.key),
    ["install:codex", "connect_ai"],
  );
  const signin = data(
    statusView(
      block({
        state: "failed",
        turnId: "t",
        code: "engine.cli_unusable",
        cli: "codex",
        cliMissing: false,
        account: "Codex",
      }),
    ),
  );
  assert.equal(signin.message, "Sign in to Codex again.");
  assert.equal(signin.next?.[0]?.key, "sign_in:Codex");
  const auth = data(
    statusView(block({ state: "failed", turnId: "t", code: "provider.auth_failed", account: "Claude_Code" })),
  );
  assert.equal(auth.next?.[0]?.key, "sign_in:Claude_Code");
});

test("an engine that stopped for a server setup cause says so, says trying again will fail the same way, and offers no Retry; the owner is sent to Console, a member to an admin", () => {
  type D = { message: string; cause?: string; retryable: boolean };
  const data = (b: ReturnType<typeof statusView>): D => (b as { block: { data: D } }).block.data;
  const member = data(statusView(block({ state: "failed", turnId: "t", code: "engine.cli_error", why: "sandbox" })));
  assert.match(member.cause ?? "", /will fail the same way until the server is fixed/);
  assert.match(member.cause ?? "", /Space owner or an admin/);
  assert.equal(member.retryable, false);
  const owner = data(
    statusView(block({ state: "failed", turnId: "t", code: "engine.cli_error", why: "image" }), { admin: true }),
  );
  assert.match(owner.cause ?? "", /needs an update before agent computers can start/);
  assert.match(owner.cause ?? "", /vyre-server update/);
  const ownerSandbox = data(
    statusView(block({ state: "failed", turnId: "t", code: "engine.cli_error", why: "sandbox" }), { admin: true }),
  );
  assert.match(ownerSandbox.cause ?? "", /needs an update before Claude Code can run here.*vyre-server update/);
  assert.ok(!/Console/.test(ownerSandbox.cause ?? ""));
  assert.ok(!/admin\.|your admin/.test(owner.cause ?? ""));
  assert.equal(owner.retryable, false);
});

test("a bare engine crash never tells the Space owner or an admin to send it to an admin", () => {
  const cause = (opts?: { admin?: boolean }): string =>
    (
      statusView(block({ state: "failed", turnId: "t", code: "engine.cli_error", exit: "1" }), opts) as {
        block: { data: { cause: string } };
      }
    ).block.data.cause;
  assert.ok(!/admin/.test(cause({ admin: true })));
  assert.match(cause({ admin: true }), /Report/);
  assert.match(cause({ admin: false }), /Space owner or an admin/);
  assert.ok(!/send them to your admin/.test(cause()));
  const none = (
    statusView(block({ state: "failed", turnId: "t", code: "engine.cli_error" }), { admin: true }) as {
      block: { data: { cause: string } };
    }
  ).block.data.cause;
  assert.match(none, /It gave no reason/);
});

test("an AI sign-in that cannot be opened says so and offers the sign-in, not a plain could-not-be-read", () => {
  const e = errorOf({ state: "failed", turnId: "t", code: "engine.signin_unopenable" });
  assert.equal(e.message, "Your AI sign-in can't be opened on this device.");
  assert.deepEqual(e.next, [{ key: "connect_ai", label: "Sign in again" }]);
});

test("a usage limit that said when it lifts puts the time in the cause, in the Space's time zone", async () => {
  const { resetWords } = await import("./status.ts");
  const zone = "America/Los_Angeles";
  const now = Date.UTC(2026, 10, 6, 18, 0); // Fri 6 Nov, 10:00 AM in Los Angeles
  assert.equal(resetWords(Date.UTC(2026, 10, 6, 23, 12), now, zone), "at 3:12 PM");
  assert.equal(resetWords(Date.UTC(2026, 10, 7, 17, 0), now, zone), "tomorrow at 9:00 AM");
  assert.equal(resetWords(Date.UTC(2026, 10, 9, 11, 12), now, zone), "on Mon 9 Nov at 3:12 AM");
  // the same instant reads differently in another zone, and the Space's zone is what applies by default
  assert.equal(resetWords(Date.UTC(2026, 10, 6, 23, 12), now, "Asia/Karachi"), "tomorrow at 4:12 AM");
});

test("a failed turn that hit a usage limit says when the account is usable again: later today, tomorrow, or on a date", async () => {
  const { mock } = await import("node:test");
  const { setCurrentZones } = await import("../../../../../../lib/zones.ts");
  setCurrentZones({ space: "America/Los_Angeles", viewer: "America/Los_Angeles" });
  // Fri 6 Nov 2026, 10:00 AM in Los Angeles
  mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 10, 6, 18, 0) });
  try {
    const cause = (resetsAt: number): string => {
      const v = statusView(block({ state: "failed", code: "provider.rate_limited", turnId: "t1", resetsAt }));
      assert.equal(v?.kind, "error");
      const data = (v as { block: { data: { message: string; cause?: string } } }).block.data;
      assert.equal(data.message, "Your AI account reached its usage limit.");
      return data.cause ?? "";
    };
    assert.equal(cause(Date.UTC(2026, 10, 6, 21, 39)), "It can be used again at 1:39 PM. Or use another account now.");
    assert.equal(
      cause(Date.UTC(2026, 10, 7, 10, 39)),
      "It can be used again tomorrow at 2:39 AM. Or use another account now.",
    );
    assert.equal(
      cause(Date.UTC(2026, 10, 9, 11, 12)),
      "It can be used again on Mon 9 Nov at 3:12 AM. Or use another account now.",
    );
  } finally {
    mock.timers.reset();
    setCurrentZones(null);
  }
  const plain = statusView(block({ state: "failed", code: "provider.rate_limited", turnId: "t1" }));
  assert.equal(
    (plain as { block: { data: { cause?: string } } }).block.data.cause,
    "Wait for it to reset, or use another account.",
  );
});

test("engine.no_model says the chat has no model and opens the model menu; Try again would fail the same way, so there is none", async () => {
  const { wordsFor } = await import("./status.ts");
  const w = wordsFor("engine.no_model");
  assert.equal(w.message, "No model is set for this chat.");
  assert.match(w.cause ?? "", /Pick one in the chat's model menu/);
  assert.deepEqual(w.next, [{ key: "pick_model", label: "Choose a model" }]);
  assert.equal(w.retryable, false);
});

test("an agent the asker may no longer reach (made in a private chat they are not in, or deleted) says so plainly, and offers no retry", () => {
  const w = wordsFor("agent_gone");
  assert.equal(w.message, "This agent is no longer available to you.");
  assert.equal(w.retryable, false);
});

test("an agent whose person left says so, and offers no retry: nobody in the chat can resume it", () => {
  const w = wordsFor("agent_owner_left");
  assert.equal(w.message, "This agent is paused, the person it belonged to has left.");
  assert.equal(w.retryable, false);
});

test("engine.policy_model says the Space only allows certain models and opens the model menu; Try again would fail the same way, so there is none", async () => {
  const { wordsFor } = await import("./status.ts");
  const w = wordsFor("engine.policy_model");
  assert.equal(w.message, "This Space only allows certain AI models.");
  assert.deepEqual(w.next, [{ key: "pick_model", label: "Choose a model" }]);
  assert.equal(w.retryable, false);
});

test("a reply with no AI account offers the other way out by who reads it: a member is told to ask an admin, an admin gets the action", async () => {
  const { spaceKeyWay } = await import("./status.ts");
  for (const code of ["no_account", "engine.no_account"]) {
    assert.deepEqual(spaceKeyWay(code, false), { line: "Or ask an admin to add a Space AI key." });
    assert.deepEqual(spaceKeyWay(code, true), {
      line: "",
      action: { key: "set_space_key", label: "Set a Space AI key" },
    });
  }
  assert.deepEqual(spaceKeyWay("host_lost", true), { line: "" });
  assert.deepEqual(spaceKeyWay("provider.unavailable", false), { line: "" });
});

test("a chat turn and a goal's check-in say the same sentence for the same cause", () => {
  for (const [code, w] of Object.entries(FAILURE_WORDS)) {
    assert.ok(KNOWN_CODES.includes(code), `${code} has words in the chat too`);
    assert.equal(wordsFor(code).message, w.what, code);
  }
});

test("a key held for a person's approval says it is waiting for the OK, offers no retry, and the same sentence reaches a goal's check-in", () => {
  const w = wordsFor("engine.key_held");
  assert.equal(w.message, "Waiting for your OK to use the Space's AI key.");
  assert.equal(w.retryable, false);
  assert.doesNotMatch(`${w.message} ${w.cause ?? ""}`, /engine\.|--|\u2014/);
  assert.notEqual(w.message, wordsFor("provider.auth_failed").message, "not the sign-in line");
});

test("a full AI plan whose work goes on by itself is a wait with a way to start it now, not a failure", () => {
  const full = { state: "failed", turnId: "t", code: "provider.rate_limited" };
  const v = statusView(block({ ...full, waits: Date.now() + 7_200_000 })) as {
    kind: string;
    text: string;
    action?: unknown;
  };
  assert.equal(v.kind, "wait");
  assert.match(v.text, /goes on by itself/);
  assert.deepEqual(v.action, { key: "continue_turn:t", label: "Try now" });
  assert.equal(statusView(block(full)).kind, "error", "with no time it is a failure, as before");
  const { turnId: _none, ...unnamed } = full;
  assert.equal(
    statusView(block({ ...unnamed, waits: Date.now() + 7_200_000 })).kind,
    "note",
    "no turn to start: words only",
  );
});

test("an answer that waits for a goal's budget says so, with no time and no button that could not help", () => {
  const v = statusView(block({ state: "failed", turnId: "t", code: "engine.goal_budget", waits: Date.now() + 60_000 }));
  assert.deepEqual(v, { kind: "note", id: "b1", text: "A goal's budget is used up. This goes on when the budget is raised." });
});

test("an answer that waits for its turn at a goal's budget asks for no money and offers nothing to press", () => {
  const v = statusView(block({ state: "failed", turnId: "t", code: "engine.goal_budget_busy", waits: Date.now() + 15_000 }));
  assert.deepEqual(v, { kind: "note", id: "b1", text: "Other work is using the goal's budget right now. This goes on when that is finished." });
});

test("an answer that waits because all AI is paused gives the reason once and offers nothing to press", () => {
  const at = { state: "failed", turnId: "t", code: "engine.ai_paused", waits: Date.now() + 60_000 };
  assert.deepEqual(statusView(block({ ...at, detail: "AI is paused in this Space. Reason: Costs" })), { kind: "note", id: "b1", text: "AI is paused in this Space. Reason: Costs. This goes on when AI is resumed." });
  assert.deepEqual(statusView(block(at)), { kind: "note", id: "b1", text: "AI is paused in this Space. This goes on when AI is resumed." });
});

test("engine.spend_limit says whose limit was used in the server's own words, and offers Try again for when it is raised", async () => {
  const { statusView } = await import("./status.ts");
  const line = "Finder has used its daily limit, counting its helpers. Raise it in Needs you, or wait until tomorrow.";
  const v = statusView({ type: "turn_status", id: "b1", data: { state: "failed", turnId: "t1", code: "engine.spend_limit", detail: line } } as never) as { block: { data: { message?: string; retryable?: boolean; cause?: string } } };
  assert.equal(v.block.data.message, line);
  assert.equal(v.block.data.retryable, true);
  assert.equal(v.block.data.cause, undefined);
});

test("the engine's own words are the reason, when the server sends them", () => {
  const view = statusView({ type: "turn_status", id: "b1", v: 1, data: { state: "failed", turnId: "trn_1", code: "engine.cli_error", said: "No conversation found." } } as never);
  assert.equal(view.kind === "error" ? (view.block.data as { cause?: string }).cause : "", "No conversation found.");
});
