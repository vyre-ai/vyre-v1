// The first-press sheet adapts to who presses: an admin chooses for everyone or just them, a member gets their own key with a quiet note, a Personal Space has one choice. A bad key stays out of the Vault, one line says why, and the typed key goes to one call only.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { find, flush, installDom, mount, press, textOf, typeInto } from "../../../../../ui/src/testing/dom.ts";
import { useContext } from "react";
import { TalkContext } from "../../../../../ui/src/Composer/index.tsx";
import type { TalkPort } from "../../../../../ui/src/Composer/index.tsx";
import { TalkHost, TalkSheet, keyFields, offersSpace } from "./TalkHost.tsx";
import type { TalkStatus } from "./TalkHost.tsx";
import type { ShellRuntime } from "../providers/runtime.tsx";

const KEY = "dg_test_key_not_a_real_key"; // secret-scan: fake
const status = (o: Partial<TalkStatus> = {}): TalkStatus => ({
  on: true,
  provider: "deepgram",
  language: "multi",
  model: "nova-3",
  source: "none",
  spaceOn: false,
  mayManage: false,
  providers: [
    {
      key: "deepgram",
      name: "Deepgram",
      keyUrl: "https://console.deepgram.com/",
      models: [{ id: "nova-3", label: "Nova 3" }],
      languages: [{ id: "multi", label: "Automatic" }],
    },
  ],
  ...o,
});
function rt(kind: "team" | "personal", answer: (cap: string, i: unknown) => unknown = () => ({})) {
  const calls: { cap: string; input: unknown }[] = [];
  const opened: string[] = [];
  return {
    calls,
    opened,
    rt: {
      space: { kind },
      call: async (cap: string, input: unknown) => {
        calls.push({ cap, input });
        return answer(cap, input);
      },
      openUrl: (u: string) => {
        opened.push(u);
      },
    } as unknown as ShellRuntime,
  };
}
const withDom = async (run: () => Promise<void>): Promise<void> => {
  const restore = installDom();
  try {
    await run();
  } finally {
    restore();
  }
};

test("who sees the choice: someone who may run a team Space", () => {
  assert.equal(offersSpace(status({ mayManage: true }), false), true);
  assert.equal(offersSpace(status({ mayManage: false }), false), false);
  assert.equal(offersSpace(status({ mayManage: true }), true), false, "a Personal Space has nobody else");
  assert.equal(offersSpace(null, false), false);
});

test("an admin sees For everyone first, and the key goes to the Space's one door", async () => {
  await withDom(async () => {
    const w = rt("team");
    let done = 0;
    const root = await mount(
      createRoot,
      <TalkSheet
        rt={w.rt}
        status={status({ mayManage: true })}
        onDone={() => {
          done++;
        }}
        onCancel={() => undefined}
      />,
    );
    assert.equal(find(root, "talk-scope-space")!.props["aria-checked"], true);
    assert.ok(find(root, "talk-scope-mine"));
    assert.equal(find(root, "talk-admin-note"), null);
    await typeInto(find(root, "talk-key"), KEY);
    await press(find(root, "talk-turn-on"));
    await flush();
    assert.equal(done, 1);
    assert.equal(w.calls.length, 1, "the key goes to one call only");
    assert.equal(w.calls[0]!.cap, "talk.space.connect");
    assert.deepEqual((w.calls[0]!.input as { fields: unknown }).fields, keyFields(KEY));
    assert.ok((w.calls[0]!.input as { idempotencyKey?: string }).idempotencyKey);
  });
});

test("an admin who picks Just me uses their own door", async () => {
  await withDom(async () => {
    const w = rt("team");
    const root = await mount(
      createRoot,
      <TalkSheet rt={w.rt} status={status({ mayManage: true })} onDone={() => undefined} onCancel={() => undefined} />,
    );
    await press(find(root, "talk-scope-mine"));
    await typeInto(find(root, "talk-key"), KEY);
    await press(find(root, "talk-turn-on"));
    await flush();
    assert.equal(w.calls[0]!.cap, "talk.connect");
  });
});

test("a member sees only their own key and a quiet note; a Personal Space shows neither the choice nor the note", async () => {
  await withDom(async () => {
    const member = await mount(
      createRoot,
      <TalkSheet rt={rt("team").rt} status={status()} onDone={() => undefined} onCancel={() => undefined} />,
    );
    assert.equal(find(member, "talk-scope-space"), null);
    assert.match(textOf(find(member, "talk-admin-note")), /An admin can turn this on for everyone/);
    const personal = await mount(
      createRoot,
      <TalkSheet
        rt={rt("personal").rt}
        status={status({ mayManage: true })}
        onDone={() => undefined}
        onCancel={() => undefined}
      />,
    );
    assert.equal(find(personal, "talk-scope-space"), null);
    assert.equal(find(personal, "talk-admin-note"), null);
  });
});

test("a bad key says one line and stays in the sheet; Not now calls nothing; a locked Vault says what to do; the link opens the provider", async () => {
  await withDom(async () => {
    const w = rt("team", () => {
      throw new Error("Deepgram did not accept that key. Check it and try again.");
    });
    let cancelled = 0,
      done = 0;
    const root = await mount(
      createRoot,
      <TalkSheet
        rt={w.rt}
        status={status()}
        onDone={() => {
          done++;
        }}
        onCancel={() => {
          cancelled++;
        }}
      />,
    );
    assert.equal(w.calls.length, 0);
    await press(find(root, "talk-turn-on")).catch(() => undefined);
    await flush();
    assert.equal(w.calls.length, 0, "nothing to send yet");
    await typeInto(find(root, "talk-key"), "bad");
    await press(find(root, "talk-turn-on"));
    await flush();
    assert.equal(done, 0);
    assert.match(textOf(find(root, "talk-error")), /did not accept that key/);
    await press(find(root, "talk-get-key"));
    assert.deepEqual(w.opened, ["https://console.deepgram.com/"]);
    await press(find(root, "talk-cancel"));
    assert.equal(cancelled, 1);
    const locked = rt("team", () => {
      throw Object.assign(new Error("Your vault key is locked."), { details: { reason: "vault_locked" } });
    });
    const r2 = await mount(
      createRoot,
      <TalkSheet rt={locked.rt} status={status()} onDone={() => undefined} onCancel={() => undefined} />,
    );
    await typeInto(find(r2, "talk-key"), "k");
    await press(find(r2, "talk-turn-on"));
    await flush();
    assert.match(textOf(find(r2, "talk-error")), /An admin can turn on Talk for everyone/);
  });
});

// ---- the Talk session is ended once, whichever way the mic stops ----

class FakeSocket {
  static all: FakeSocket[] = [];
  listeners: Record<string, () => void> = {};
  closed = 0;
  constructor(
    public url: string,
    public protocols: string[],
  ) {
    FakeSocket.all.push(this);
  }
  addEventListener(t: string, f: () => void): void {
    this.listeners[t] = f;
  }
  close(): void {
    this.closed++;
  }
}

async function withSession(
  run: (h: {
    port: () => TalkPort;
    ends: () => { sessionId: string }[];
    page: Record<string, () => void>;
  }) => Promise<void>,
): Promise<void> {
  await withDom(async () => {
    const g = globalThis as Record<string, unknown>;
    const page: Record<string, () => void> = {};
    const had = { ws: g["WebSocket"], add: g["addEventListener"], rem: g["removeEventListener"] };
    g["WebSocket"] = FakeSocket;
    g["addEventListener"] = (t: string, f: () => void) => void (page[t] = f);
    g["removeEventListener"] = (t: string) => void delete page[t];
    FakeSocket.all = [];
    let n = 0;
    const w = rt("team", (cap) => {
      if (cap === "talk.status") return status({ source: "own" });
      if (cap === "talk.session")
        return {
          sessionId: `ses_${++n}`,
          provider: "deepgram",
          url: "wss://dg.example/x",
          protocols: ["token", "t"],
          source: "own",
          expiresIn: 30,
        };
      return { minutes: 1, recorded: true };
    });
    let seen: TalkPort | null = null;
    const Probe = () => {
      seen = useContext(TalkContext);
      return null;
    };
    try {
      await mount(
        createRoot,
        <TalkHost rt={w.rt}>
          <Probe />
        </TalkHost>,
      );
      await flush();
      await run({
        port: () => seen as TalkPort,
        ends: () => w.calls.filter((c) => c.cap === "talk.session_end").map((c) => c.input as { sessionId: string }),
        page,
      });
    } finally {
      g["WebSocket"] = had.ws;
      g["addEventListener"] = had.add;
      g["removeEventListener"] = had.rem;
      if (had.ws === undefined) delete g["WebSocket"];
      if (had.add === undefined) delete g["addEventListener"];
      if (had.rem === undefined) delete g["removeEventListener"];
    }
  });
}

test("the mic socket closing by itself ends the session once, with the id talk.session gave", async () => {
  await withSession(async (h) => {
    const port = h.port();
    assert.ok(port, "the shell gives a port on the web");
    await port.session();
    const sock = port.deps!.openSocket!("wss://dg.example/x", ["token", "t"]) as unknown as FakeSocket;
    assert.deepEqual(h.ends(), [], "nothing ends while it listens");
    sock.listeners["close"]!();
    sock.listeners["close"]!();
    assert.deepEqual(h.ends(), [{ sessionId: "ses_1" }]);
  });
});

test("the person stopping (the engine closes the socket) ends the session once", async () => {
  await withSession(async (h) => {
    const port = h.port();
    await port.session();
    const sock = port.deps!.openSocket!("wss://dg.example/x", []) as unknown as FakeSocket;
    (sock as unknown as { close(): void }).close();
    (sock as unknown as { close(): void }).close();
    assert.deepEqual(h.ends(), [{ sessionId: "ses_1" }]);
    assert.equal(sock.closed, 2, "the real socket is still closed");
  });
});

test("the page hiding ends the open session; a new session first closes the one before", async () => {
  await withSession(async (h) => {
    const port = h.port();
    await port.session();
    await port.session();
    assert.deepEqual(h.ends(), [{ sessionId: "ses_1" }]);
    h.page["pagehide"]!();
    assert.deepEqual(h.ends(), [{ sessionId: "ses_1" }, { sessionId: "ses_2" }]);
    h.page["pagehide"]!();
    assert.equal(h.ends().length, 2, "nothing open, nothing more to end");
  });
});

test("asked for the voice agents speak with, the sheet asks for an ElevenLabs key, whatever Talk listens with", async () => {
  await withDom(async () => {
    const w = rt("team");
    const two = status({ mayManage: true });
    two.providers = [...two.providers, { ...two.providers[0]!, key: "elevenlabs", name: "ElevenLabs", keyUrl: "https://elevenlabs.io/app/settings/api-keys" }];
    const root = await mount(createRoot, <TalkSheet rt={w.rt} status={two} only="space" onDone={() => undefined} onCancel={() => undefined} />);
    assert.match(textOf(find(root, "talk-provider")!), /ElevenLabs/);
    assert.doesNotMatch(textOf(find(root, "talk-provider")!), /Deepgram/);
    await typeInto(find(root, "talk-key"), KEY);
    await press(find(root, "talk-turn-on"));
    await flush();
    assert.equal(w.calls[0]!.cap, "talk.space.connect");
    assert.equal((w.calls[0]!.input as { provider: string }).provider, "elevenlabs");
  });
});
