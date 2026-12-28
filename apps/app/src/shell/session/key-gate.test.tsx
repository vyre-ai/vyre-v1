import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { act } from "react";
import { createRoot } from "test-renderer";
import { find, flush, installDom, press, textOf } from "../../../../../ui/src/testing/dom.ts";
import type { Node as TreeNode } from "../../../../../ui/src/testing/dom.ts";
import { KeyGate, NOTICE_LINE, NoPasswordKey, SHEET_LINE } from "./KeyGate.tsx";
import { lockName } from "./stored.ts";
import { forgetKey, keepKey, keyIsKept, rehandKey } from "../../../../../client/src/gateway/key-keeper.ts";

const text = (h: string): string => h.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

test("a Space server over https is checked at launch behind the calm loading state; an address with no key door goes straight in", () => {
  const checked = renderToStaticMarkup(
    <KeyGate baseUrl="https://team.example.com" token="t" name="Ilian">
      <p>the shell</p>
    </KeyGate>,
  );
  assert.match(checked, /data-testid="lock-checking"/);
  assert.doesNotMatch(text(checked), /the shell/, "no shell flash before it is known whether the key is held");
  const plain = renderToStaticMarkup(
    <KeyGate baseUrl="http://10.0.0.2:7777" token="t" name="Ilian">
      <p>the shell</p>
    </KeyGate>,
  );
  assert.match(plain, /the shell/, "plain http to another machine never holds a key");
});

test("on this computer a calm loading state shows until the daemon answers: no blank page, no shell flash behind the lock", () => {
  const html = renderToStaticMarkup(
    <KeyGate baseUrl="http://127.0.0.1:1" token="t" name="Ilian">
      <p>the shell</p>
    </KeyGate>,
  );
  assert.match(html, /data-testid="lock-checking"/);
  assert.match(html, /data-icon="vyre-mark"/, "the mark, not a blank page");
  assert.doesNotMatch(text(html), /the shell/);
});

test("the key is kept in memory only for the session and dropped on sign-out; plain http to another machine is never handed it", async () => {
  keepKey(new Uint8Array(32).fill(5), "t");
  assert.equal(keyIsKept("t"), true);
  assert.equal(await rehandKey("http://10.0.0.2:7777", "t"), false);
  forgetKey();
  assert.equal(keyIsKept(), false);
});

test("the lock greets the first name of the display name, and the username only for a session saved before that was kept", () => {
  assert.equal(lockName({ displayName: "Nadia Noor", username: "nadia" }), "Nadia");
  assert.equal(lockName({ username: "nadia" }), "nadia");
  assert.equal(lockName({}), "");
  assert.equal(lockName({ displayName: "  ", username: "nadia" }), "nadia");
});

test("the key is handed again when the link becomes live (first time or back after a drop) on a Space with a key door, and never otherwise", async () => {
  const { handOnLive } = await import("../../../../../client/src/gateway/key-keeper.ts");
  assert.equal(handOnLive("offline", "live", true), true, "first live after the session opened");
  assert.equal(handOnLive("reconnecting", "live", true), true, "back after a drop");
  assert.equal(handOnLive("live", "live", true), false);
  assert.equal(handOnLive("live", "offline", true), false);
  assert.equal(handOnLive("offline", "live", false), false, "no key door: plain http to another machine");
});

test("an open app that holds the key asks the Space again every beat and hands it over; one that holds none asks nothing; the stop ends it", async () => {
  const { watchKey } = await import("../../../../../client/src/gateway/key-keeper.ts");
  const ticks: Array<() => void> = [];
  const calls: string[] = [];
  const set = ((f: () => void) => {
    ticks.push(f);
    return 1;
  }) as unknown as typeof setInterval;
  let cleared = 0;
  const clear = (() => {
    cleared++;
  }) as unknown as typeof clearInterval;
  const rehand = (async (url: string, token: string) => {
    calls.push(`${url}|${token}`);
    return true;
  }) as unknown as typeof rehandKey;
  forgetKey();
  const stop = watchKey("https://team.example.com", () => "tok", { set, clear, rehand });
  ticks[0]!();
  assert.deepEqual(calls, [], "a device that was never unlocked here has no key to hand over");
  keepKey(new Uint8Array(32).fill(9), "tok");
  ticks[0]!();
  assert.deepEqual(calls, ["https://team.example.com|tok"]);
  stop();
  assert.equal(cleared, 1);
  forgetKey();
  assert.equal(
    watchKey("http://10.0.0.2:7777", () => "tok", { set, clear, rehand })(),
    undefined,
    "no key door, nothing watched",
  );
  assert.equal(ticks.length, 1);
});

test("the launch lock for a Space server: shown only when no one holds the key and the account has a password; Not now is offered there", async () => {
  const { remoteGateState } = await import("./key-unlock.ts");
  const calls: string[] = [];
  const mk = (o: { kept?: boolean; holds?: boolean | null; pw?: "yes" | "no" | "unknown" }) => ({
    kept: () => o.kept === true,
    rehand: async () => {
      calls.push("rehand");
      return true;
    },
    serverHolds: async () => {
      calls.push("asked");
      return o.holds === undefined ? false : o.holds;
    },
    passwordKey: async () => o.pw ?? "yes",
  });
  assert.equal(
    await remoteGateState(mk({ kept: true })),
    "open",
    "an app that holds the key hands it over and goes in",
  );
  assert.deepEqual(calls, ["rehand"]);
  calls.length = 0;
  assert.equal(
    await remoteGateState(mk({ holds: true })),
    "open",
    "the server already holds it (another device unlocked)",
  );
  assert.equal(
    await remoteGateState(mk({ holds: null })),
    "open",
    "a server that did not answer is not read as locked",
  );
  assert.equal(
    await remoteGateState(mk({ holds: false, pw: "no" })),
    "open",
    "an account that signed in another way has no password to ask for",
  );
  assert.equal(await remoteGateState(mk({ holds: false, pw: "unknown" })), "open");
  assert.equal(
    await remoteGateState(mk({ holds: false, pw: "yes" })),
    "locked",
    "relaunched, the server lost it, nobody holds it: the lock shows",
  );
});

test("mid-session the app stays on screen: the lock is a quiet notice in the top bar with Unlock and no dismiss; the full-screen lock is for launch only", async () => {
  const { noticeAfterBeat } = await import("./key-unlock.ts");
  assert.equal(
    noticeAfterBeat("locked"),
    "show",
    "a restart that lost the key raises the notice, every time it is found",
  );
  assert.equal(noticeAfterBeat("open"), "clear", "another device unlocked: it clears");
  assert.equal(NOTICE_LINE, "Sign-ins locked");
  assert.match(SHEET_LINE, /unlocks your sign-ins on this server/);
});

test("an Unlock sheet asked for on a Space server carries its own words and the way out for a forgotten password", async () => {
  const gate = await import("./vault-gate.ts");
  let seen: unknown;
  gate.registerVaultPrompt(async (_u, words) => {
    seen = words;
    return true;
  });
  const forgot = (): void => undefined;
  assert.equal(
    await gate.askVaultUnlock(async () => undefined, { title: "Unlock your sign-ins", sub: SHEET_LINE, forgot }),
    true,
  );
  assert.deepEqual(seen, { title: "Unlock your sign-ins", sub: SHEET_LINE, forgot });
  gate.registerVaultPrompt(null);
});

test("signed in means unlocked: the gate goes in when the node holds the key or this app can hand it over, and stays signed in (never signs out, never locks) when no key exists on this device", async () => {
  const { gateState } = await import("./KeyGate.tsx");
  const mk = (o: {
    st: "held" | "locked" | "unreachable" | "signedout";
    restored?: boolean;
    handed?: boolean;
    pw?: "yes" | "no" | "unknown";
    own?: boolean;
  }) =>
    gateState({
      own: o.own ?? true,
      restored: o.restored === true,
      status: async () => o.st,
      rehand: async () => o.handed !== false,
      passwordKey: async () => o.pw ?? "yes",
    });
  assert.equal(await mk({ st: "held" }), "open");
  assert.equal(
    await mk({ st: "locked", restored: true }),
    "open",
    "a node that restarted gets the key from the device copy",
  );
  assert.equal(
    await mk({ st: "locked", restored: false }),
    "open",
    "a session signed in before keys were kept on the device (an update from rc.22) keeps its sign-in; the Vault asks once where needed",
  );
  assert.equal(
    await mk({ st: "locked", restored: true, handed: false }),
    "open",
    "a key the node refused never deletes the saved sign-in",
  );
  assert.equal(await mk({ st: "locked", pw: "no" }), "nopassword");
  assert.equal(await mk({ st: "locked", pw: "unknown" }), "open");
  assert.equal(await mk({ st: "unreachable" }), "wait", "a daemon still starting is waited for");
  assert.equal(await mk({ st: "signedout" }), "open", "a sign-in that ran out goes straight on to signing in");
  assert.equal(
    await mk({ st: "unreachable", own: false }),
    "open",
    "a Space server that did not answer is not read as locked",
  );
});

test("a session with no Vault key on this device is told why, once, in one line", async () => {
  const { KEY_READY_LINE } = await import("./SessionGate.tsx");
  assert.equal(KEY_READY_LINE, "Sign in once more so Vyre can keep your Vault ready on this device.");
});

test("an account with no password key is told so and can go on or sign out", () => {
  const n = text(renderToStaticMarkup(<NoPasswordKey onContinue={() => undefined} onSignOut={() => undefined} />));
  assert.match(n, /No password here/);
  assert.match(n, /Continue/);
  assert.match(n, /Sign out/);
});

test("a Space server that does not hold the key, from an app with none to hand over, asks for the password at once; this computer and an account with no password do not", async () => {
  const { gateState } = await import("./KeyGate.tsx");
  const mk = (o: {
    own: boolean;
    st?: "held" | "locked" | "unreachable";
    restored?: boolean;
    pw?: "yes" | "no" | "unknown";
  }) => ({
    own: o.own,
    restored: o.restored === true,
    status: async () => o.st ?? "locked",
    rehand: async () => true,
    passwordKey: async () => o.pw ?? "yes",
  });
  assert.equal(await gateState(mk({ own: false })), "ask", "a reloaded tab after a server restart");
  assert.equal(await gateState(mk({ own: false, st: "held" })), "open");
  assert.equal(
    await gateState(mk({ own: false, restored: true })),
    "open",
    "the app still has the key: handed over silently",
  );
  assert.equal(await gateState(mk({ own: false, pw: "no" })), "nopassword");
  assert.equal(await gateState(mk({ own: false, pw: "unknown" })), "open", "not read as no password");
  assert.equal(await gateState(mk({ own: false, st: "unreachable" })), "open");
  assert.equal(await gateState(mk({ own: true })), "open", "this computer keeps its own flow");
});

test("the prompt waits for the shell to draw it, asks once with the sign-ins words, and says what happened", async () => {
  const { askForKey, ASK_TITLE, SHEET_LINE } = await import("./KeyGate.tsx");
  let mounted = false;
  let slept = 0;
  const asked: Array<{ title?: string; sub?: string }> = [];
  const r = await askForKey("https://team.example.com", "t", {
    mounted: () => mounted,
    sleep: async () => {
      if (++slept === 3) mounted = true;
    },
    ask: (async (_u: unknown, words?: { title?: string; sub?: string }) => {
      asked.push(words ?? {});
      return true;
    }) as never,
  });
  assert.equal(r, "unlocked");
  assert.equal(slept, 3);
  assert.deepEqual(asked, [{ title: ASK_TITLE, sub: SHEET_LINE }]);
  assert.equal(
    await askForKey("https://team.example.com", "t", { mounted: () => true, ask: (async () => false) as never }),
    "cancelled",
  );
  assert.equal(
    await askForKey("https://team.example.com", "t", { mounted: () => false, sleep: async () => {} }),
    "no_prompt",
  );
  assert.equal(
    await askForKey("https://team.example.com", "t", {
      mounted: () => false,
      sleep: async () => {},
      live: () => false,
    }),
    "no_prompt",
  );
});

test("the hand-over after a password sign-in says why it failed instead of hiding it", async () => {
  const { handKeyAfterSignIn } = await import("./key-unlock.ts");
  const keys = { personKeyByPassword: "a", publicKey: "b", privateKeyWrapped: "c" };
  const crypto = (open: () => Promise<unknown>) =>
    (async () => ({ openBundle: open, heldKeyOf: () => new Uint8Array(32), wipeOpened: () => undefined })) as never;
  let kept = 0;
  const keep = (async () => {
    kept++;
  }) as never;
  const go = (k: typeof keys | undefined, open: () => Promise<unknown>, hold: () => Promise<boolean>) =>
    handKeyAfterSignIn("https://team.example.com", "t", "pw", k, { open: crypto(open), hold: hold as never, keep });
  assert.deepEqual(
    await go(
      undefined,
      async () => ({}),
      async () => true,
    ),
    { ok: false, why: "no_keys" },
  );
  assert.deepEqual(
    await go(
      { ...keys, personKeyByPassword: "" },
      async () => ({}),
      async () => true,
    ),
    { ok: false, why: "no_keys" },
  );
  assert.deepEqual(
    await go(
      keys,
      async () => {
        throw new Error("bad");
      },
      async () => true,
    ),
    { ok: false, why: "wrong_bundle" },
  );
  assert.deepEqual(
    await go(
      keys,
      async () => ({}),
      async () => false,
    ),
    { ok: false, why: "refused" },
  );
  assert.deepEqual(
    await go(
      keys,
      async () => ({}),
      async () => {
        throw new Error("net");
      },
    ),
    { ok: false, why: "unreachable" },
  );
  assert.equal(kept, 0, "nothing kept for a hand-over that did not happen");
  assert.deepEqual(
    await go(
      keys,
      async () => ({}),
      async () => true,
    ),
    { ok: true },
  );
  assert.equal(kept, 1);
});

test("the no password notice holds the page writes until Continue, not while it is shown", async () => {
  const realFetch = globalThis.fetch;
  const realLocation = (globalThis as { location?: unknown }).location;
  const calls: string[] = [];
  const responded = (path: string): unknown =>
    path === "/local/vault/key/status"
      ? { held: false }
      : path === "/v1/identity/keys_get"
        ? { data: { keys: {} } }
        : { data: {} };
  (globalThis as { location?: unknown }).location = { pathname: "/v2/c/thr_1" };
  globalThis.fetch = (async (input: string | URL | Request) => {
    const path = new URL(String(input)).pathname;
    calls.push(path);
    return new Response(JSON.stringify(responded(path)), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const restore = installDom();
  forgetKey();
  const root = createRoot();
  try {
    await act(async () => {
      root.render(
        <KeyGate baseUrl="http://127.0.0.1:59999" token="no-password-test" name="Ilian">
          <p>the shell</p>
        </KeyGate>,
      );
    });
    await flush();
    await flush();
    const tree: TreeNode = root.container;
    assert.match(textOf(tree), /No password here/, "the notice is shown");
    assert.equal(calls.includes("/v1/home/opened"), false, "no opening write before Continue");
    assert.equal(calls.includes("/v1/devices/touch"), false, "no device touch before Continue");
    await press(find(tree, "lock-continue"));
    await flush();
    await flush();
    assert.equal(calls.filter((p) => p === "/v1/home/opened").length, 1, "opening write goes on Continue");
    assert.equal(calls.filter((p) => p === "/v1/devices/touch").length, 1, "device touch goes on Continue");
  } finally {
    await act(async () => root.unmount());
    forgetKey();
    restore();
    globalThis.fetch = realFetch;
    (globalThis as { location?: unknown }).location = realLocation;
  }
});

test("a server that refuses the key (Docker reached as localhost) opens the app at the first look, and the key is not sent to it", async () => {
  const { gateState } = await import("./KeyGate.tsx");
  const never = async (): Promise<never> => assert.fail("nothing more is asked after a no");
  assert.equal(await gateState({ own: true, restored: true, status: async () => "refused", rehand: never, passwordKey: never }), "open");
  const sent: string[] = [];
  const f = (async (url: string) => (sent.push(url), new Response("{}", { status: 403 }))) as unknown as typeof fetch;
  await keepKey(new Uint8Array(32).fill(5), "t");
  assert.equal(await rehandKey("http://localhost:7777", "t", f), false);
  assert.deepEqual(sent, ["http://localhost:7777/local/vault/key/status"]);
  forgetKey();
});
