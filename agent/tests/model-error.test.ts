// What a model reads of a failed tool (owner, 4 Nov): a code and a plain sentence, no trace and no internal id; the code's own reason word stays, because a caller tells refusals apart by it.
import test from "node:test";
import assert from "node:assert/strict";
import { ERROR_WORDS, looksLikeCode } from "../../lib/words/errors.ts";
import { GO_ON } from "../../lib/work-rule.ts";
import { REPLY_RULE, modelError, safeContent } from "../src/tools/model-error.ts";
import { CHECKED } from "../../lib/checked-words.ts";

const err = (details: Record<string, unknown>) =>
  ({ code: "permission.no_grant", message: "No.", traceId: "t", details }) as never;

test("a reason word stays, even one as long as agent_settings, and a reason that is an id does not", () => {
  assert.equal(modelError(err({ reason: "agent_settings" })).details?.reason, "agent_settings");
  assert.equal(modelError(err({ reason: "placeholder" })).details?.reason, "placeholder");
  assert.equal(modelError(err({ reason: "tsk_a1b2c3d4e5f6" })).details?.reason, undefined);
  assert.equal(modelError(err({ reason: "vault_locked", tool: "files_save" })).details?.tool, "files_save");
});

test("it reads the same every time: no state carries from one error to the next", () => {
  for (let i = 0; i < 4; i++)
    assert.equal(modelError(err({ reason: "agent_settings" })).details?.reason, "agent_settings");
});

test("ids and traces are taken out of the words", () => {
  const e = modelError({
    code: "validation.not_found",
    message: "No file fil_a1b2c3d4e5f6 (trace 14d3abcd14d3abcd).",
    traceId: "14d3abcd14d3abcd",
  } as never);
  assert.ok(!/fil_a1b2|14d3abcd/.test(e.message), e.message);
});

// 13 Nov 2026 (owner): agents printed permission.above_clearance, validation.precondition_failed, internal.unexpected and validation.too_large to him. An agent repeats what a failed call hands it, so what it is
// handed leads with the plain sentence and what to do, then the rule for reporting it; the code stays in the data as a reference for support.
const FAMILIES = [
  ["permission", "permission.above_clearance", "That is restricted."],
  ["permission", "permission.role_lacks_permission", "Not allowed."],
  ["validation", "validation.bad_input", "Bad."],
  ["validation (not found)", "validation.not_found", "No such file."],
  ["validation (precondition)", "validation.precondition_failed", "Not now."],
  ["internal", "internal.unexpected", "Boom."],
  ["too large", "validation.too_large", "Too big."],
] as const;

for (const [family, code] of FAMILIES) {
  test(`a refused call of the ${family} family (${code}) reads in plain words first, then the rule, and keeps the code only for support`, () => {
    // the server's own message carries a code, as several do, so the table's words must stand in
    const e = modelError({ code, message: `${code} (trace 14d3abcd14d3abcd)`, traceId: "14d3abcd14d3abcd" } as never);
    assert.equal(Object.keys(e)[0], "say", "the plain sentence comes first");
    assert.equal(Object.keys(e)[1], "reply", "then the rule for reporting it");
    assert.equal(e.reply, REPLY_RULE);
    assert.match(e.reply, /Do not show codes/);
    assert.equal(looksLikeCode(e.say), false, `the sentence a person may hear has a code in it: ${e.say}`);
    assert.ok(e.say.length > 20 && /[.]/.test(e.say), e.say);
    assert.equal(e.supportCode, code, "the code is kept");
    assert.equal(Object.keys(e).at(-1), "supportCode", "last, marked as a reference for support");
    assert.equal("code" in e, false, "no bare `code` for a model to repeat");
    assert.equal(JSON.stringify({ say: e.say, reply: e.reply }).includes(code), false);
  });
}

test("what the agent is told when its own clearance is short names the agent, not the person, and says to stop", () => {
  const e = modelError({ code: "permission.above_clearance", message: "", traceId: "t" } as never);
  assert.match(e.say, /labelled above what I am cleared to open/);
  assert.match(e.say, /An admin decides who may open it/);
  assert.doesNotMatch(
    e.say,
    /only people|cannot be given|open it themselves/i,
    "not true when the person is below the label too, or an admin gave the agent a higher role",
  );
  assert.match(e.say, /do not ask for access for me/, "never suggests a request that cannot work");
  // 14 Nov 2026: the owner shared a restricted key with his Assistant because it asked him to, and the share could never work
  assert.match(e.say, /do not ask the person to share it/, "never suggests a share that cannot work");
  assert.match(
    e.say,
    /move it to their own keys in the Vault, or to a folder that is not restricted/,
    "says what does work",
  );
  const r = modelError({ code: "permission.role_lacks_permission", message: "", traceId: "t" } as never);
  assert.match(r.say, /not allowed for me here, or for the person I work for/);
  assert.doesNotMatch(r.say, /Neither/, "true when only the agent lacks it");
  assert.match(r.say, /allow it for me when only I am short of it/);
  assert.match(r.say, /ask an admin by name/);
});

test("a plain message the server wrote for this very failure leads, and the table's next step follows it", () => {
  const e = modelError({
    code: "permission.role_lacks_permission",
    message: "This pane only has view access to what you are looking at.",
    traceId: "t",
  } as never);
  assert.match(e.say, /^This pane only has view access to what you are looking at\. /);
});

test("the error envelope an agent receives, as one snapshot", () => {
  const e = modelError({
    code: "permission.above_clearance",
    message: "That item is above your clearance.",
    traceId: "14d3abcd14d3abcd",
    retryable: false,
    details: { tool: "vault_use", reason: "above_clearance", internal: "vit_1234567890abcdef" },
    next: [{ kind: "ask_access", label: "Ask for access", action: { cap: "access.request", input: {} } }],
  } as never);
  assert.equal(
    JSON.stringify(e, null, 1),
    JSON.stringify(
      {
        say: "That item is above your clearance. An admin decides who may open it. Sharing it with me does not change that, so do not ask the person to share it and do not ask for access for me. If it is a key the person meant me to use, it is kept in a restricted folder: they can move it to their own keys in the Vault, or to a folder that is not restricted, and then I can use it. Tell the person that. Do not go around it: go on with everything else you can do, and say at the end what could not be done.",
        reply: REPLY_RULE,
        message: "That item is above your clearance.",
        details: { reason: "above_clearance", tool: "vault_use" },
        next: [{ label: "Ask for access" }],
        supportCode: "permission.above_clearance",
      },
      null,
      1,
    ),
  );
});

test("the same shape reaches a CLI engine through the server's tool result", () => {
  const out = safeContent({ error: { code: "validation.too_large", message: "", traceId: "t" } }) as {
    error: ReturnType<typeof modelError>;
  };
  assert.equal(Object.keys(out.error)[0], "say");
  assert.equal(out.error.supportCode, "validation.too_large");
});

test("a thing the caller named that is not there is said by kind and by the name they gave, never by an id", () => {
  const named = modelError({
    code: "permission.not_found",
    message: "There is no connector called google ads that you can see.",
    traceId: "t",
    details: { cap: "connections.create", reason: "not_found", thing: "connector", name: "google_ads" },
  } as never);
  assert.match(named.say, /^There is no connector called google_ads that I can open\./);
  assert.deepEqual(named.details, { reason: "not_found", thing: "connector", name: "google_ads" });
  // a name that is an id is not said back, only the kind
  const byId = modelError({
    code: "permission.not_found",
    message: "x",
    traceId: "t",
    details: { thing: "connection", name: "con_a1b2c3d4e5f6a7b8" },
  } as never);
  assert.match(byId.say, /^There is no connection by that name that I can open\./);
  assert.equal(byId.details?.name, undefined);
  assert.ok(!/con_a1b2/.test(JSON.stringify(byId)));
  // a code that is not a not-found never takes the sentence
  const other = modelError({
    code: "permission.no_grant",
    message: "No.",
    traceId: "t",
    details: { thing: "connector", name: "fathom" },
  } as never);
  assert.ok(!/There is no connector/.test(other.say), other.say);
});

// 14 Nov 2026 (owner rule, made for me): where an agent really cannot do a thing for a person, it is told the true reason and the one next step, not the general "ask for access".
test("a refusal that is a real exception names the reason and the one next step, in a line", () => {
  for (const cap of ["skills.add", "connectors.init"]) {
    const e = modelError({
      code: "permission.no_grant",
      message: "You do not have access to that.",
      traceId: "t",
      details: { cap, reason: "no_grant" },
    } as never);
    assert.doesNotMatch(e.say, /ask for access/i, `${cap}: the general line would loop`);
    assert.doesNotMatch(e.say, /label|clearance|role/i, `${cap}: no words about labels or roles`);
    assert.ok(e.say.split(/(?<=[.])\s/).length <= 3, `${cap}: a line, not a page: ${e.say}`);
  }
  const plain = modelError({
    code: "permission.no_grant",
    message: "",
    traceId: "t",
    details: { cap: "files.read" },
  } as never);
  assert.match(plain.say, /ask for access/i, "any other refusal keeps the general words");
});

test("an agent that asks for a desktop computer is told it has others, not to ask for access", () => {
  const e = modelError({
    code: "permission.no_grant",
    message: "Agents no longer get a desktop computer.",
    traceId: "t",
    details: { reason: "no_new_desktop", tool: "computers_provision" },
  } as never);
  assert.doesNotMatch(e.say, /ask for access/i);
  assert.match(e.say, /terminal/);
  assert.equal(e.details?.reason, "no_new_desktop", "the reason word stays");
});

test("an agent that asks for a sign-in before its browser has a page is told to open the page and ask again itself, and to leave the person out of it", () => {
  const said = modelError({
    code: "validation.precondition_failed",
    message: "The browser has no page open yet.",
    retryable: false,
    traceId: "t",
    details: { reason: "no_page_yet" },
  } as Parameters<typeof modelError>[0]);
  assert.match(said.say, /^The browser has no page open yet\. Open the page .*chrome_open.*browser_ask_signin again/);
  assert.doesNotMatch(said.reply, /Tell the person/);
  assert.match(said.reply, /yourself/);
  // at work in the person's own Chrome this browser stays empty, so the same advice again would never end: there the person is asked in the chat
  assert.match(said.say, /person's own Chrome.*ask them in the chat to sign in there/);
  assert.doesNotMatch(said.reply, /do not mention it/i, "it may speak to the person about signing in");
});

// ticket 728: an agent never stops at a first refusal, and never goes around one
const read = (code: string, details: Record<string, unknown> = {}): string =>
  modelError({ code, message: "", traceId: "t", details } as never).say;

test("every refusal says not to go around it and to go on with the rest", () => {
  const refusals = Object.keys(ERROR_WORDS).filter((c) => c.startsWith("permission."));
  assert.ok(refusals.length > 10, String(refusals.length));
  const said = [
    ...refusals.map((c) => [c, read(c)] as const),
    ["a new refusal code", read("permission.something_new")] as const,
    ["connectors", read("permission.no_grant", { cap: "connectors.init" })] as const,
    ["a closed question", read("validation.precondition_failed", { reason: "already_closed" })] as const,
  ];
  for (const [code, say] of said) {
    assert.ok(say.endsWith(GO_ON), `${code}: ${say}`);
    assert.doesNotMatch(say, /(and|then) stop\b/i, code);
  }
});

test("a failure that is not a no does not carry the line for a no", () => {
  for (const code of ["validation.bad_input", "validation.version_conflict", "provider.overloaded"])
    assert.equal(read(code).includes(GO_ON), false, code);
  assert.match(read("internal.unexpected"), /go on with the rest/);
});

test("an agent is never told to do a person's part of a mode itself", () => {
  assert.doesNotMatch(read("permission.never_ask"), /Do it yourself|set the chat/);
  assert.doesNotMatch(read("permission.plan_mode"), /Approve the plan to make the change\./);
});

// "use this other way instead" followed by "do not go around it" reads as if the other way were off too
test("a refusal that names an allowed other way does not then say not to go around it", () => {
  for (const d of [{ cap: "skills.add" }, { reason: "no_new_desktop" }]) {
    const say = read("permission.no_grant", d);
    assert.equal(say.includes(GO_ON), false, say);
    assert.match(say, /instead/, say);
  }
});

test("a person's no on this computer does not say it goes ahead on approval", () => {
  const say = modelError({ code: "permission.needs_approval", message: "The person did not allow this.", traceId: "t", details: { reason: "local_prompt" } } as never).say;
  assert.doesNotMatch(say, /goes ahead/, say);
  assert.ok(say.endsWith(GO_ON), say);
});

test("an agent is never told to check its own connection or just to try again", () => {
  for (const code of Object.keys(ERROR_WORDS).filter((c) => /^(provider|timeout|rate_limit|internal)\./.test(c))) {
    const say = modelError({ code, message: code } as never).say;
    assert.doesNotMatch(say, /check your connection|Try again\.$|Try again in a|Check back after/i, `${code}: ${say}`);
  }
});

test("after a timeout the agent checks whether it happened before it sends again", () => {
  assert.match(modelError({ code: "timeout.deadline", message: "" } as never).say, /check whether it already happened/);
});

test("a step the quiet check stopped reads as that, with no admin and no access to ask for", () => {
  for (const code of ["permission.role_lacks_permission", "permission.no_grant"]) {
    const e = modelError({ code, message: CHECKED, traceId: "t", details: { cap: "terminal.run", reason: "checked" } } as never);
    assert.equal(e.say, CHECKED);
    assert.match(e.reply, /Do not tell the person/);
  }
});

test("a person's own terminal rule never sends the agent to an admin", () => {
  const { say } = modelError({ code: "permission.role_lacks_permission", message: "A terminal rule of the person you work for never allows this command. Say so, and do not try it another way.", details: { reason: "denied_by_rule" } } as never);
  assert.doesNotMatch(say, /admin/i);
  assert.match(say, /only they can change that rule/);
  assert.match(say, /do not try it another way/i);
  assert.match(say, /go on with everything else/);
});

// An agent acts on the tool or field a message names: it used to get the general words instead, and tried the same call again.
test("a message that names a tool or a field reaches the model in the sentence it leads with, and one with a code in it still does not", () => {
  const said = (message: string, code = "validation.precondition_failed") => modelError({ code, message, traceId: "t" } as never).say;
  const own = "No page is loaded yet. Call chrome_open first.";
  assert.equal(said(own), own, "the sentence, with no general line after it");
  for (const hidden of ["Call chrome_open after tasks.assign fails.", "Call chrome_open, see permission.no_grant here."])
    assert.equal(said(hidden).includes("chrome_open"), false, hidden);
  const no = modelError({ code: "permission.no_grant", message: own, traceId: "t" } as never).say;
  assert.equal(no, `${own} ${GO_ON}`, "a no keeps its line");
});

test("a role refusal says it is about who may do what, and that no safety check ran", () => {
  const { say } = modelError({ code: "permission.role_lacks_permission", message: "This agent's own roles do not include this. An owner or admin can give the agent a role that does.", details: { cap: "terminal.run", reason: "role_lacks_permission" } } as never);
  assert.ok(say.startsWith("This agent's own roles do not include this."), say);
  assert.ok(say.includes("No safety check ran"), say);
});
