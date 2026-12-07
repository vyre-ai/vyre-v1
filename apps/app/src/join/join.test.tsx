// Join screens (spec 3.13, ARCH 7.13): the rules, the stage machine from the invite to the finish, every page rendered in both modes, and the first-run checklist.
// Screens render with react-dom/server over react-native-web (ruling 28). A flat, one-column pattern: no gradients, blurs or split panes.
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { Checklist } from "./Checklist.tsx";
import { JoinFlow, makeRecoveryCode } from "./JoinFlow.tsx";
import { ENTRY } from "./palette.ts";
import {
  RUN_STEPS,
  createSpaceResolutionGate,
  initialState,
  meter,
  normalizeSpaceAddress,
  reduce,
  refreshJoinInvite,
  resolveSpaceInvite,
  signInValid,
  strength,
  suggestions,
  usernameOk,
  valid,
} from "./logic.ts";
import type { Action, FlowState, JoinInvite } from "./logic.ts";
import { Shell } from "../shell/spaces/Shell.tsx";
import { createSampleShell, samplePlace } from "../shell/spaces/sample.tsx";

const INVITE: JoinInvite = {
  space: "Northwind",
  host: "northwind",
  by: "Imran Ibarra",
  role: "Member",
  email: "imran@northwind.example",
  names: { first: "Dana", last: "Whitfield" },
  deviceName: "Dana's MacBook",
  starting: { agents: ["Intake", "Billing"], projects: ["Rivera matter"] },
  sso: ["Google", "Okta"],
  github: true,
  adminKey: true,
};
const TAKEN = ["imran", "maya", "admin"];
const rules = { isTaken: (u: string) => TAKEN.includes(u) };
const step = (s: FlowState, ...actions: Action[]): FlowState => actions.reduce((acc, a) => reduce(acc, a, rules), s);
const html = (initial: Partial<FlowState>, extra: Partial<Parameters<typeof JoinFlow>[0]> = {}): string =>
  renderToStaticMarkup(<JoinFlow invite={INVITE} initial={initial} isTaken={rules.isTaken} hold {...extra} />);
/** The opening tag that carries a test id. */
const tagOf = (out: string, id: string): string => out.match(new RegExp(`<[^>]*data-testid="${id}"[^>]*>`))?.[0] ?? "";
const FILLED = { user: "dana", pw: "harbor-lamp-ninety", pw2: "harbor-lamp-ninety" };

test("password strength, usernames and suggestions follow the rules", () => {
  assert.deepEqual(
    ["", "abc", "abcdefgh", "Abcdefgh1234", "Correct-horse-battery-staple"].map(strength),
    [0, 0, 1, 3, 4],
  );
  assert.deepEqual([0, 1, 2, 3, 4].map(meter), [0, 1, 2, 3, 3]);
  for (const ok of ["dana", "d.whit", "a_b-c9"]) assert.ok(usernameOk(ok), ok);
  for (const bad of ["ab", "1dana", "Dana", "has space", "x".repeat(25)]) assert.ok(!usernameOk(bad), bad);
  assert.deepEqual(
    suggestions("Dana", "Whitfield", "imran", (u) => !TAKEN.includes(u)),
    ["dana.whitfield", "danaw", "dana-ops"],
  );
  assert.deepEqual(
    suggestions("", "", "x", () => true),
    [],
  );
  assert.deepEqual(
    suggestions("Maya", "Chen", "maya", (u) => u !== "maya.chen"),
    ["mayac", "maya-ops"],
  );
});

test("Space addresses require HTTPS outside explicit local development", () => {
  assert.equal(normalizeSpaceAddress(" northwind.example "), "https://northwind.example");
  assert.equal(normalizeSpaceAddress("HTTPS://Northwind.Example/path/"), "https://northwind.example/path");
  assert.equal(normalizeSpaceAddress("http://localhost:3000/"), "http://localhost:3000");
  assert.equal(normalizeSpaceAddress("http://127.0.0.1:3000/"), "http://127.0.0.1:3000");
  assert.equal(normalizeSpaceAddress("http://[::1]:3000/"), "http://[::1]:3000");
  for (const address of [
    "",
    "http://northwind.example",
    "tauri://localhost",
    "file:///Users/imran",
    "vyre://join",
    "mailto:hello@example.com",
  ]) {
    assert.equal(normalizeSpaceAddress(address), null, address);
  }
});

test("a bare Space name is that name under vyre.run; an address or localhost is left as typed", () => {
  assert.equal(normalizeSpaceAddress("northwind"), "https://northwind.vyre.run");
  assert.equal(normalizeSpaceAddress(" Northwind "), "https://northwind.vyre.run");
  assert.equal(normalizeSpaceAddress("north-wind2"), "https://north-wind2.vyre.run");
  assert.equal(normalizeSpaceAddress("northwind.example"), "https://northwind.example");
  assert.equal(normalizeSpaceAddress("localhost"), "https://localhost");
  assert.equal(normalizeSpaceAddress("a"), "https://a", "too short to be a name, left to the address rules");
});

test("the connect reducer owns the address, failure, and distinct resolved destinations", () => {
  let s = initialState(INVITE, { stage: "connect" });
  s = step(s, { t: "set", patch: { spaceAddress: "northwind.example" } });
  assert.equal(s.spaceAddress, "northwind.example");
  s = step(s, { t: "space_resolving", intent: "signin" });
  assert.equal(s.spaceResolving, true);
  s = step(s, { t: "space_failed", message: "Could not verify this Space." });
  assert.deepEqual([s.spaceResolving, s.spaceError], [false, "Could not verify this Space."]);
  s = step(s, { t: "space_resolving", intent: "signin" }, { t: "space_resolved" });
  assert.equal(s.stage, "signin");
  s = step(
    initialState(INVITE, { stage: "connect" }),
    { t: "space_resolving", intent: "onboarding" },
    { t: "space_resolved" },
  );
  assert.equal(s.stage, "accept");
});

test("a Space resolver receives only the normalized address and must return before credentials can open", async () => {
  const calls: string[] = [];
  const resolved = resolveSpaceInvite(" Northwind.Example ", async (address) => {
    calls.push(address);
    return INVITE;
  });
  assert.deepEqual(calls, ["https://northwind.example"], "the connection begins with a normalized address");
  assert.equal(await resolved, INVITE, "the verified invite arrives asynchronously");
  await assert.rejects(
    resolveSpaceInvite("tauri://localhost", async () => INVITE),
    /valid https/i,
  );
});

test("editing a Space address invalidates its stale deferred response and lets the new address resolve", async () => {
  let releaseA!: (invite: JoinInvite) => void;
  let releaseB!: (invite: JoinInvite) => void;
  let releaseUnmounted!: (invite: JoinInvite) => void;
  const a = new Promise<JoinInvite>((resolve) => {
    releaseA = resolve;
  });
  const b = new Promise<JoinInvite>((resolve) => {
    releaseB = resolve;
  });
  const unmounted = new Promise<JoinInvite>((resolve) => {
    releaseUnmounted = resolve;
  });
  const gate = createSpaceResolutionGate();
  let invite = INVITE;
  let stage: "connect" | "signin" = "connect";
  const commit = (request: number, resolved: JoinInvite): void => {
    if (!gate.isCurrent(request)) return;
    invite = resolved;
    stage = "signin";
  };
  const requestA = gate.begin();
  void a.then((resolved) => commit(requestA, resolved));
  gate.invalidate();
  releaseA({ ...INVITE, space: "Alpha" });
  await a;
  assert.deepEqual(
    [invite.space, stage],
    ["Northwind", "connect"],
    "editing to Space B prevents stale Space A from opening credentials",
  );
  const requestB = gate.begin();
  void b.then((resolved) => commit(requestB, resolved));
  releaseB({ ...INVITE, space: "Beta" });
  await b;
  assert.deepEqual(
    [invite.space, stage],
    ["Beta", "signin"],
    "the edited Space can resolve after invalidating the old request",
  );
  const requestUnmounted = gate.begin();
  void unmounted.then((resolved) => commit(requestUnmounted, resolved));
  gate.dispose();
  releaseUnmounted({ ...INVITE, space: "Gone" });
  await unmounted;
  assert.equal(invite.space, "Beta", "unmounted flows never commit a verified Space");
});

test("a fresh connection names the Space first, in the one sheet, before any credentials", () => {
  const out = html({ stage: "connect" });
  for (const text of ["Sign in", "Space", "New here?"]) assert.ok(out.includes(text), text);
  assert.match(out, /data-testid="space-address"/);
  assert.doesNotMatch(out, /data-testid="si-user"/, "credentials wait for a verified Space");
  assert.doesNotMatch(out, /data-testid="si-password"/);
  assert.match(out, /data-testid="join-panel"/, "the same sheet as every other entry screen");
  assert.match(out, /data-testid="auth-form-mark"/);
  assert.equal(out.match(/data-testid="step-/g)?.length, 1);
  assert.doesNotMatch(
    tagOf(out, "get-started"),
    /aria-disabled="true"/,
    "creating or joining a Space does not require an existing address",
  );
  assert.match(tagOf(out, "resolve-space"), /aria-disabled="true"/, "sign-in still requires a valid address");
  const ready = html({ stage: "connect", spaceAddress: "northwind.example" });
  assert.doesNotMatch(tagOf(ready, "get-started"), /aria-disabled="true"/);
  assert.doesNotMatch(tagOf(ready, "resolve-space"), /aria-disabled="true"/);
});

test("each step enables Continue only when it can go on", () => {
  const s0 = step(initialState(INVITE), { t: "web" });
  assert.equal(s0.stage, "steps");
  assert.equal(valid(s0, rules), true, "names come from the invite");
  assert.equal(valid({ ...s0, last: " " }, rules), false);
  const s1 = { ...s0, step: 1 as const };
  assert.equal(valid({ ...s1, ...FILLED }, rules), true);
  assert.equal(valid({ ...s1, ...FILLED, user: "imran" }, rules), false, "a taken username");
  assert.equal(valid({ ...s1, ...FILLED, pw2: "different" }, rules), false, "passwords differ");
  assert.equal(valid({ ...s1, ...FILLED, pw: "short", pw2: "short" }, rules), false, "too short");
  assert.equal(
    valid({ ...s1, ...FILLED, pw: "abcdefgh", pw2: "abcdefgh" }, rules),
    true,
    "the same rule as the owner's form: eight characters; strength advises, it does not block with no reason",
  );
  const s2 = { ...s0, step: 2 as const };
  assert.equal(valid(s2, rules), true, "the recovery code is optional");
  assert.equal(valid({ ...s2, rec: true, saved: false }, rules), false, "a recovery code that was made must be saved");
  assert.equal(valid({ ...s2, rec: true, saved: true }, rules), true);
  // prototype scene member-1-join: no device-name step and no AI step; the device name defaults to this computer's and the AI account is asked once, after joining
  assert.equal(valid({ ...s2, device: " " }, rules), true, "the device name is never asked");
});

test("the journey: invite landing, three steps, setup, finish; Back returns and Escape-style back leaves the steps", () => {
  let s = initialState(INVITE);
  assert.equal(s.stage, "accept");
  assert.equal(s.ai, "admin", "the admin's key is the default when there is one");
  s = step(s, { t: "web" });
  s = step(s, { t: "next" });
  assert.equal(s.step, 1);
  assert.equal(step(s, { t: "next" }).step, 1, "Continue does nothing while the step is not valid");
  s = step(s, { t: "set", patch: FILLED }, { t: "next" });
  assert.equal(s.step, 2);
  s = step(s, { t: "recovery_open", code: "K7QM-4TXD-92HB-WPLE" });
  assert.deepEqual([s.sheet, s.rec, s.code], [true, "new", "K7QM-4TXD-92HB-WPLE"]);
  assert.equal(step(s, { t: "next" }).step, 2, "the sheet blocks Continue");
  assert.equal(step(s, { t: "recovery_done" }).sheet, true, "Done needs the box ticked");
  s = step(s, { t: "recovery_close" });
  assert.deepEqual([s.sheet, s.rec, s.saved], [false, false, false], "Cancel on a code that was not saved forgets it");
  s = step(s, { t: "recovery_open", code: "NEWC-ODE0" });
  assert.equal(s.code, "NEWC-ODE0");
  s = step(s, { t: "set", patch: { saved: true } }, { t: "recovery_done" });
  assert.deepEqual([s.sheet, s.rec], [false, true]);
  s = step(s, { t: "next" });
  assert.equal(s.stage, "run", "the recovery code is the last step; the AI account is asked once, after joining");
  const total = RUN_STEPS("Northwind").length;
  assert.equal(total, 4);
  for (let i = 0; i < total + 2; i++) s = step(s, { t: "run_tick", total });
  assert.equal(s.run, total, "the run never passes its last line");
  s = step(s, { t: "run_done" });
  assert.equal(s.stage, "done");
  // a failed join goes back to the last step with the reason
  const failed = step({ ...s, stage: "run" }, { t: "failed", message: "That username was taken a moment ago." });
  assert.deepEqual([failed.stage, failed.step, failed.error], ["steps", 2, "That username was taken a moment ago."]);
  assert.equal(step(initialState(INVITE), { t: "back" }).stage, "accept");
  assert.equal(
    step(step(initialState(INVITE), { t: "web" }), { t: "back" }).stage,
    "accept",
    "Back from the first step returns to the landing",
  );
});

test("sign-in goes username and password, then the code, then in; Back unwinds", () => {
  let s = step(initialState(INVITE), { t: "signin" });
  assert.equal(s.stage, "signin");
  assert.equal(signInValid(s), false);
  s = step(s, { t: "set", patch: { siUser: "dana", siPw: "pw" } });
  assert.equal(signInValid(s), true);
  s = step(s, { t: "next" });
  assert.equal(s.si, "totp");
  assert.equal(signInValid(s), false);
  assert.equal(signInValid({ ...s, siCode: "12345" }), false);
  assert.equal(signInValid({ ...s, siCode: "123456" }), true);
  assert.equal(step(s, { t: "back" }).si, "pw");
  assert.equal(step(step(s, { t: "back" }), { t: "back" }).stage, "accept");
  assert.equal(step({ ...s, siCode: "123456" }, { t: "next" }).stage, "done");
});

test("the invite landing offers supported app/download actions, browser and sign-in", () => {
  const out = html({}, { onOpenApp: () => undefined, onDownload: () => undefined });
  for (const text of [
    "Join Northwind",
    "Imran Ibarra invited you",
    "Member",
    "Open in Vyre",
    "Get Vyre",
    "Continue in the browser",
    "I have an account",
  ]) {
    assert.ok(out.includes(text), text);
  }
  assert.equal(out.match(/data-testid="step-accept"/g)?.length, 1);
  assert.ok(!html({}).includes('data-testid="open-app"'));
  assert.ok(!html({}).includes('data-testid="download"'));
  assert.ok(!out.includes('data-testid="back"'), "the landing has no Back");
  assert.ok(html({}).includes(">Accept invite<"), "in the desktop app the one action is to accept");
});

test("step 1: welcome, name and photo, what the person starts with", () => {
  const out = html({ stage: "steps", step: 0 });
  for (const text of [
    "Welcome to Northwind",
    "First name",
    "Last name",
    "You start with",
    "Intake, Billing",
    "Rivera matter",
    "Change photo",
  ]) {
    assert.ok(out.includes(text) || out.includes(text.replace("&#x27;", "'")), text);
  }
  assert.match(out, /value="Dana"/);
  assert.match(out, /value="Whitfield"/);
  assert.match(out, /data-testid="dots"/);
  assert.match(out, /aria-label="Step 1 of 3"/);
  assert.match(out, /Continue/);
  const bare = renderToStaticMarkup(
    <JoinFlow invite={{ ...INVITE, starting: undefined }} initial={{ stage: "steps", step: 0 }} hold />,
  );
  assert.doesNotMatch(bare, /start with/, "no section when the invite names nothing");
});

test("step 2: the username at the Space address, the strength meter and the messages", () => {
  const ok = html({ stage: "steps", step: 1, ...FILLED });
  for (const text of ["Your Vyre account", "Username", "Password", "Confirm"]) assert.ok(ok.includes(text), text);
  assert.match(ok, /data-testid="username-ok"/);
  assert.match(ok, /aria-label="Password strength 3 of 3"/);
  const empty = html({ stage: "steps", step: 1, ...FILLED, pw: "", pw2: "" });
  assert.doesNotMatch(empty, /Password strength/, "an empty password shows no meter of grey dashes");
  assert.match(empty, /data-testid="strength-idle"/);
  const taken = html({ stage: "steps", step: 1, ...FILLED, user: "imran" });
  assert.match(taken, /@imran is taken\./);
  assert.match(taken, /data-testid="suggest-dana.whitfield"/);
  assert.doesNotMatch(taken, /data-testid="username-ok"/);
  const mism = html({ stage: "steps", step: 1, ...FILLED, pw2: "nope" });
  assert.match(mism, /The passwords do not match\./);
  assert.match(
    html({ stage: "steps", step: 1, user: "9x" }),
    /Use 3 to 24 letters or digits, starting with a letter\./,
  );
  assert.match(
    html({ stage: "steps", step: 1, user: "dana", pw: "short", pw2: "short" }),
    /Use at least 8 characters\./,
    "a greyed Continue always says why",
  );
});

test("the account form and sign-in each have a show-password control and one error line", () => {
  const create = html({ stage: "steps", step: 1, ...FILLED });
  const signIn = html({ stage: "signin", si: "pw" });
  assert.match(create, /data-testid="password-visibility"/);
  assert.match(create, /aria-label="Show password"/);
  assert.match(signIn, /data-testid="si-password-visibility"/);
  assert.match(signIn, /aria-label="Show password"/);
  assert.match(html({ stage: "steps", step: 1, ...FILLED, pw2: "nope" }), /role="alert"/);
  assert.doesNotMatch(create, /role="alert"/);
});

test("auth choices stay distinct and every phone row has a 44px touch target", () => {
  const signIn = html({ stage: "signin", si: "pw" });
  const ai = html({ stage: "steps", step: 3, ...FILLED });
  assert.match(signIn, /data-testid="sign-in-sso"/);
  assert.match(signIn, /data-testid="sign-in-github"/);
  assert.doesNotMatch(tagOf(signIn, "sign-in-sso"), /GitHub/);
  assert.match(signIn, /height:44px/);
  assert.match(ai, /min-height:44px/);
});

test("every compact phone control keeps a 44px hit target without enlarging its visual", () => {
  const device = html({ stage: "steps", step: 2, ...FILLED });
  const sheet = html({ stage: "steps", step: 2, ...FILLED, rec: "new", sheet: true, code: "K7QM-4TXD-92HB-WPLE" });
  const signIn = html({ stage: "signin", si: "pw" });
  for (const id of ["next", "saved", "copy-code", "si-password-visibility"]) {
    const out = id === "next" || id === "si-password-visibility" ? signIn : sheet;
    assert.match(tagOf(out, id), /(?:min-)?height:44px/, id);
  }
  // "Trust this device" is not offered: nothing used it (rc.22 client walk). A real trusted-device behaviour would hook in at JoinFlow submit and identity.signin's device argument.
  assert.ok(
    !/trust/i.test(device) && !device.includes('data-testid="trust"'),
    "the join step has no Trust this device row",
  );
});

test("GitHub-only sign-in does not render an empty single sign-on section", () => {
  const githubOnly = renderToStaticMarkup(
    <JoinFlow invite={{ ...INVITE, sso: [], github: true }} initial={{ stage: "signin" }} hold />,
  );
  assert.match(githubOnly, /data-testid="sign-in-github"/);
  assert.doesNotMatch(githubOnly, /Single sign-on|data-testid="sign-in-sso"/);
});

test("taken usernames give a truthful fallback when no suggestions are available", () => {
  const out = renderToStaticMarkup(
    <JoinFlow
      invite={{ ...INVITE, names: { first: "", last: "" } }}
      initial={{ stage: "steps", step: 1, ...FILLED, user: "imran" }}
      isTaken={rules.isTaken}
      hold
    />,
  );
  assert.match(out, /@imran is taken\. Choose a different username\./);
  assert.doesNotMatch(out, /Try one of the suggestions below\.|data-testid="suggestions"/);
});

test("step 3: the optional recovery code, and its sheet with the code and the box", () => {
  const dev = html({ stage: "steps", step: 2, ...FILLED });
  for (const text of ["Recovery code", "Optional", "Create"]) assert.ok(dev.includes(text), text);
  assert.ok(!dev.includes("Device name"), "the device name is never asked");
  assert.ok(!dev.includes("Trust this device"), "no Trust this device row: nothing used it");
  assert.doesNotMatch(dev, /role="switch"/, "no switch on this step");
  assert.doesNotMatch(dev, /data-testid="join-sheet"/);
  const sheet = html({ stage: "steps", step: 2, ...FILLED, rec: "new", sheet: true, code: "K7QM-4TXD-92HB-WPLE" });
  for (const text of ["Your recovery code", "K7QM-4TXD-92HB-WPLE", "Copy", "Save", "I saved it", "Cancel", "Done"])
    assert.ok(sheet.includes(text), text);
  assert.match(sheet, /role="dialog"/);
  const box = tagOf(sheet, "saved");
  assert.ok(box.includes('role="checkbox"') && box.includes('aria-checked="false"'), box);
  const saved = html({ stage: "steps", step: 2, ...FILLED, rec: true, saved: true });
  assert.match(saved, /Saved/);
  assert.match(saved, />View</);
});

test("the join asks no AI question: the AI account is asked once, after joining", () => {
  const last = html({ stage: "steps", step: 2, ...FILLED });
  assert.doesNotMatch(last, /Connect your AI|ai-sub|ai-none/);
});

test("setup shows a progress bar and the current line; done says welcome and offers to open the Space", () => {
  const run = html({ stage: "run", step: 3, run: 2, ...FILLED });
  assert.match(run, /Setting up Northwind/);
  assert.match(run, /Syncing your projects/);
  assert.match(run, /role="progressbar"/);
  assert.doesNotMatch(run, /Open Northwind/);
  const done = html({ stage: "done", step: 3, ...FILLED });
  assert.match(done, /You&#x27;re all set|You're all set/);
  assert.match(done, /Welcome, Dana\./);
  assert.match(done, /Open Northwind/);
  assert.match(
    html({ stage: "done", step: 3, ...FILLED, ai: "none" }),
    /Your assistant waits until you connect an AI\./,
  );
});

test("an expired invite says who to ask and offers their address", () => {
  const out = html({}, { expired: true });
  for (const text of ["This invite expired", "Ask Imran for a new one", "Email Imran", "imran@northwind.example"])
    assert.ok(out.includes(text), text);
  const noAddress = html({}, { expired: true, invite: { ...INVITE, email: undefined } as never });
  assert.ok(noAddress.includes("Ask Imran for a new one"));
  assert.doesNotMatch(noAddress, /data-testid="email-inviter"/, "no button that can do nothing");
});

test("sign-in lists single sign-on and GitHub and no passkey; the second factor asks for six digits", () => {
  const pw = html({ stage: "signin", si: "pw" });
  for (const text of ["Sign in to Northwind", "Username", "Password", "Or continue with", "Google", "Okta", "GitHub"])
    assert.ok(pw.includes(text), text);
  assert.doesNotMatch(pw, /passkey/i);
  assert.match(pw, /disabled/, "Continue waits for a username and password");
  const noGithub = renderToStaticMarkup(
    <JoinFlow invite={{ ...INVITE, github: false, sso: [] }} initial={{ stage: "signin" }} hold />,
  );
  assert.doesNotMatch(noGithub, /Or continue with/);
  const totp = html({ stage: "signin", si: "totp", siUser: "dana", siPw: "x" }, { onRecoveryCode: () => undefined });
  assert.doesNotMatch(
    html({ stage: "signin", si: "totp", siUser: "dana", siPw: "x" }),
    /recovery-code-link/,
    "no link with nothing behind it",
  );
  for (const text of ["Enter the code", "6 digit code", "Use a recovery code", "Sign in"])
    assert.ok(totp.includes(text), text);
  assert.match(totp, /maxlength="6"/i);
});

test("the checklist counts what is done, locks the assistant behind the AI account, and says All set when finished", () => {
  const items = [
    { key: "photo_and_title" as const, title: "Add a photo and title", done: true },
    { key: "connect_mailbox_and_calendar" as const, title: "Connect your mailbox and calendar", done: false },
    { key: "meet_assistant" as const, title: "Meet your assistant", done: false },
  ];
  const out = renderToStaticMarkup(
    <Checklist
      space="Northwind"
      items={items}
      visible
      assistantLocked
      heading="Good morning, Dana"
      dateLine="Friday, October 24"
    />,
  );
  for (const text of [
    "Good morning, Dana",
    "Friday, October 24",
    "Get started",
    "1 of 4",
    "Connect an AI account",
    "Your assistant stays locked until you do",
    "Add a photo and title",
    "Done",
    "So agents can draft and schedule for you",
    "Connect an AI account first",
    "Locked",
    "Hide",
  ])
    assert.ok(out.includes(text), text);
  assert.doesNotMatch(
    out,
    /data-testid="join-panel"|data-testid="join-frame"/,
    "the checklist is a page of Home's layout, not a modal over a wash",
  );
  assert.match(out, /data-testid="go-connect_mailbox_and_calendar"/);
  assert.doesNotMatch(out, /data-testid="go-meet_assistant"/, "a locked step has no action");
  assert.doesNotMatch(out, /data-testid="go-photo_and_title"/, "a done step has no action");
  const all = renderToStaticMarkup(
    <Checklist space="Northwind" items={items.map((i) => ({ ...i, done: true }))} visible />,
  );
  assert.match(all, /All set/);
  assert.doesNotMatch(all, /data-testid="checklist"/);
  assert.match(renderToStaticMarkup(<Checklist space="Northwind" items={items} visible={false} />), /All set/);
});

test("the pages are one sheet: one column, no gradients or blurs, and tokens only, so no page has a theme of its own", () => {
  const pages: Partial<FlowState>[] = [
    {},
    { stage: "steps", step: 0 },
    { stage: "steps", step: 1, ...FILLED },
    { stage: "steps", step: 2, ...FILLED, rec: "new", sheet: true, code: "A" },
    { stage: "steps", step: 3, ...FILLED },
    { stage: "run", step: 3, run: 1 },
    { stage: "done", step: 3 },
    { stage: "signin" },
  ];
  for (const p of pages) {
    const out = html(p, {});
    assert.doesNotMatch(out, /gradient|blur\(|backdrop-filter/i, JSON.stringify(p));
    assert.equal(out.match(/data-testid="join-panel"/g)?.length, 1, "one sheet");
    assert.equal(out.match(/data-testid="step-/g)?.length, 1, "one centred column");
    if (p.step !== 0)
      assert.doesNotMatch(
        out.replaceAll("rgba(0,0,0,0.00)", ""),
        /#[0-9a-fA-F]{3,8}\b|rgba?\(/,
        `tokens only: ${JSON.stringify(p)}`,
      ); // step 0 holds the person's generated face, which has its own colours
  }
  for (const value of Object.values(ENTRY)) assert.match(value, /^var\(--[a-z0-9-]+\)$/, "every role is one token");
});
test("recovery codes are four groups of four from an alphabet with no look-alikes", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 50; i++) {
    const code = makeRecoveryCode();
    assert.match(code, /^([A-HJKMNP-TV-Z2-9]{4}-){3}[A-HJKMNP-TV-Z2-9]{4}$/);
    seen.add(code);
  }
  assert.equal(seen.size, 50);
});

test("auth forms carry the Space's tile and top Back before the column, the primary after the fields", () => {
  const out = html({ stage: "signin", siUser: "dana" });
  assert.match(out, /data-testid="auth-form-mark"/);
  assert.match(out, /data-testid="entry-space-tile"/);
  assert.ok(
    out.indexOf('data-testid="back"') < out.indexOf('data-testid="step-sign-in"'),
    "Back belongs above the fields",
  );
  assert.ok(
    out.indexOf('data-testid="join-bar"') > out.indexOf('data-testid="si-password"'),
    "the primary action follows the fields",
  );
  assert.ok(
    html({ stage: "connect" }).includes('data-icon="vyre-mark"'),
    "before a Space is known it is the Vyre mark",
  );
});

test("late invite metadata cannot replace a resolved destination or reuse another host’s credential flow", () => {
  const discovered = { ...INVITE, space: "Verified Northwind" };
  assert.equal(refreshJoinInvite(INVITE, discovered), discovered, "same-host name discovery can refresh the header");
  const elsewhere = { ...INVITE, host: "other-space.example", space: "Other Space" };
  assert.equal(refreshJoinInvite(discovered, elsewhere), discovered, "stale metadata for another host is ignored");
  assert.notEqual(
    JoinFlow({ invite: INVITE }).key,
    JoinFlow({ invite: elsewhere }).key,
    "a host change remounts rather than retaining credentials",
  );
});

test("sign-in never prints a bare IP address or localhost under the title, but a real host name stays", () => {
  const at = (host: string): string =>
    renderToStaticMarkup(<JoinFlow invite={{ ...INVITE, host }} initial={{ stage: "signin" }} hold />);
  for (const host of ["127.0.0.1", "127.0.0.1:7777", "localhost:3000", "192.168.1.20", "[::1]"])
    assert.doesNotMatch(at(host), new RegExp(host.replace(/[.[\]]/g, "\\$&")), host);
  assert.match(at("space.acme.example"), /space\.acme\.example/);
});

test("a first sign-in or join shows the server's code in plain words, at a typed address and from an invite link alike", () => {
  const withCode = { ...INVITE, fingerprint: "AB12CD34EF567890" };
  const typed = { spaceAddress: "northwind.example" };
  const signin = renderToStaticMarkup(<JoinFlow invite={withCode} initial={{ stage: "signin", ...typed }} hold />);
  assert.doesNotMatch(signin, /Check this code/, "the sign-in screen keeps the code behind a quiet link");
  assert.match(signin, /Check this server/);
  const accept = renderToStaticMarkup(<JoinFlow invite={withCode} initial={{ stage: "accept", ...typed }} hold />);
  assert.match(accept, /Check this code matches the one your admin sees: ab12 cd34 ef56 7890/);
  const fromLink = renderToStaticMarkup(<JoinFlow invite={withCode} initial={{ stage: "accept" }} hold />);
  assert.match(
    fromLink,
    /Check this code matches the one your admin sees: ab12 cd34 ef56 7890/,
    "the link's own code is shown too",
  );
  assert.doesNotMatch(
    renderToStaticMarkup(<JoinFlow invite={INVITE} initial={{ stage: "signin", ...typed }} hold />),
    /Check this code/,
    "a server with no code shows no line",
  );
});

test("a taken username says so in words and offers This is me, sign in, which carries the name to the sign-in step", () => {
  const out = html({ stage: "steps", step: 1, user: "maya", pw: "harbor-lamp-ninety", pw2: "harbor-lamp-ninety" });
  assert.match(out, /@maya is taken\./);
  assert.ok(tagOf(out, "this-is-me"), "the sign-in way out is offered under the taken name");
  assert.match(out, /This is me, sign in/);
  assert.match(
    out,
    /color:var\(--accent\)[^>]*>This is me, sign in/,
    "the way out is in the accent colour, not the quiet grey",
  );
  assert.match(out, /font-weight:600[^>]*>This is me, sign in/, "at an action link's weight");
  assert.equal(
    tagOf(
      html({ stage: "steps", step: 1, user: "dana", pw: "harbor-lamp-ninety", pw2: "harbor-lamp-ninety" }),
      "this-is-me",
    ),
    "",
    "not offered for a free name",
  );
  const moved = step(
    { ...initialState(INVITE), stage: "steps", step: 1, user: "maya" },
    { t: "set", patch: { siUser: "maya", siPw: "" } },
    { t: "signin" },
  );
  assert.deepEqual([moved.stage, moved.siUser, moved.si], ["signin", "maya", "pw"]);
});
