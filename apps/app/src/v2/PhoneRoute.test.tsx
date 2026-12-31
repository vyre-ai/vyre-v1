// /v2 in a narrow window: the phone surface is the app, every press goes to a screen, and Back returns.
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "test-renderer";
import { find, flush, installDom, textOf } from "../../../../ui/src/testing/dom.ts";
import type { Node } from "../../../../ui/src/testing/dom.ts";
import { createRegistry, registry as appRegistry } from "../../../../ui/src/v2/registry.ts";
import type { Surface, SurfaceCtx } from "../../../../ui/src/v2/surface.ts";
import { RoutedPhone } from "./PhoneRoute.tsx";
import { V2Route } from "./V2Route.tsx";
import { placeOfScreen, phoneTarget, screenOfPlace } from "./phone-nav.ts";

test("every press on the phone has a screen to go to", () => {
  const kinds = ["project", "thread", "ask", "asks", "mail", "find", "account", "space", "loop", "running", "activity", "skills", "settings", "customize", "spent", "huddle", "home", "back", "file", "table", "app", "vault"];
  for (const kind of kinds) assert.notEqual(phoneTarget({ kind, id: "x" }), null, kind);
  assert.equal(phoneTarget({ kind: "nothing-we-know" }), null);
});

test("an address and a phone screen name the same place", () => {
  for (const place of ["", "p/calls", "p/calls/t/v3"]) assert.equal(placeOfScreen(screenOfPlace(place)), place);
});

interface Entry {
  state: unknown;
  path: string;
}

/** A window of the given width with a history that goes back. */
function browser(narrow: boolean, path = "/v2"): { path(): string } {
  const g = globalThis as Record<string, unknown>;
  const pops = new Set<() => void>();
  const stack: Entry[] = [{ state: null, path }];
  const location = { pathname: path, search: "" };
  g["location"] = location;
  g["history"] = {
    get state() {
      return stack.at(-1)!.state;
    },
    pushState(state: unknown, _t: string, url: string) {
      stack.push({ state, path: url });
      location.pathname = url;
    },
    replaceState(state: unknown, _t: string, url: string) {
      stack[stack.length - 1] = { state, path: url };
      location.pathname = url;
    },
    back() {
      stack.pop();
      location.pathname = stack.at(-1)!.path;
      for (const f of pops) f();
    },
  };
  g["matchMedia"] = () => ({ matches: narrow, addEventListener() {}, removeEventListener() {} });
  g["addEventListener"] = (t: string, f: () => void) => void (t === "popstate" && pops.add(f));
  g["removeEventListener"] = (_t: string, f: () => void) => void pops.delete(f);
  return { path: () => location.pathname };
}

function app(): { reg: ReturnType<typeof createRegistry>; log: string[]; press: { open(t: object): void; act(a: object): void; ask?(text: string): void } } {
  const log: string[] = [];
  const press = { open: (_t: object): void => undefined, act: (_a: object): void => undefined, over: (_t: object): void => undefined, ask: (_text: string): void => undefined };
  const reg = createRegistry();
  const surface = (name: string) => ({
    load: async () => ({
      mount: (el: unknown, ctx: SurfaceCtx): Surface => {
        log.push(`${name} mount ${ctx.view ?? ""} ${ctx.id ?? ""}`.trim());
        const page = el as { drawnBy?: string };
        if (page.drawnBy) log.push(`${name} drawn on the page of ${page.drawnBy}`);
        page.drawnBy = name;
        if (ctx.ownBox && (name === "view" || name === "phone")) log.push(`${name} shows its own box`);
        if (name === "phone") press.open = (t) => ctx.onOpen(t as never);
        else {
          press.over = (t) => ctx.onOpen(t as never);
          press.ask = (text) => ctx.askAgent?.(text);
        }
        press.act = (a) => ctx.onAction(a as never);
        return {
          update: (c) => {
            if (c.draft) log.push(`${name} box ${c.draft}`);
            if (c.view !== undefined) log.push(`${name} ${c.view} ${c.id ?? ""}`.trim());
            if (name === "data") log.push(`data told ${JSON.stringify(c.id)}`);
          },
          unmount: () => void log.push(`${name} unmount`),
        };
      },
    }),
  });
  for (const n of ["shell", "phone", "files", "view", "team", "settings", "data", "goal", "tasks"]) reg.add(n, n, surface(n));
  return { reg, log, press };
}

const saved = ["location", "history", "matchMedia", "addEventListener", "removeEventListener"];
async function inWindow(narrow: boolean, path: string, run: (w: { path(): string }) => Promise<void>): Promise<void> {
  const g = globalThis as Record<string, unknown>;
  const before = saved.map((k) => [k, g[k]] as const);
  const undo = installDom();
  try {
    await run(browser(narrow, path));
  } finally {
    undo();
    for (const [k, v] of before) g[k] = v;
  }
}

const settle = async (): Promise<void> => {
  await act(async () => void (await flush()));
};

test("a wide window gets the shell, a narrow one the phone", async () => {
  for (const narrow of [false, true])
    await inWindow(narrow, "/v2", async () => {
      const { reg, log } = app();
      const r = createRoot();
      await act(async () => r.render(<V2Route registry={reg} />));
      await settle();
      assert.match(log[0]!, narrow ? /^phone mount home/ : /^shell mount/);
      await act(async () => r.render(<></>));
    });
});

test("on the phone a press opens its screen with its own address, and Back returns", async () => {
  await inWindow(true, "/v2", async (w) => {
    const { reg, log, press } = app();
    const r = createRoot();
    await act(async () => r.render(<V2Route registry={reg} />));
    await settle();
    await act(async () => press.open({ kind: "project", id: "calls" }));
    assert.equal(w.path(), "/v2/p/calls");
    await act(async () => press.open({ kind: "thread", id: "calls:v3" }));
    assert.equal(w.path(), "/v2/p/calls/t/v3");
    await act(async () => press.open({ kind: "back" }));
    assert.equal(w.path(), "/v2/p/calls");
    await act(async () => press.open({ kind: "back" }));
    assert.equal(w.path(), "/v2");
    assert.deepEqual(log.slice(1), ["phone threads calls", "phone thread calls:v3", "phone threads calls", "phone home"]);
    await act(async () => r.render(<></>));
  });
});

test("an address opened on a thread shows that thread, and Back is Home", async () => {
  await inWindow(true, "/v2/p/calls/t/v3", async (w) => {
    const { reg, log, press } = app();
    const r = createRoot();
    await act(async () => r.render(<V2Route registry={reg} />));
    await settle();
    assert.equal(log[0], "phone mount thread calls:v3");
    await act(async () => press.open({ kind: "back" }));
    assert.equal(w.path(), "/v2");
    await act(async () => r.render(<></>));
  });
});

test("an address of a goal or of Tasks opens that screen on the phone, not Home, and Back is Home", async () => {
  for (const [path, first] of [["/v2/w/goal/gol_1", "goal mount  gol_1"], ["/v2/w/tasks", "tasks mount"]] as const)
    await inWindow(true, path, async (w) => {
      const { reg, log } = app();
      const r = createRoot();
      await act(async () => r.render(<V2Route registry={reg} />));
      await settle();
      assert.ok(log.includes(first), `${path}: ${log.join()}`);
      assert.equal(w.path(), path);
      const back = find(r.container as unknown as Node, "phone-over-back");
      assert.ok(back, path);
      await act(async () => (back.props as { onClick(): void }).onClick());
      assert.equal(w.path(), "/v2");
      await act(async () => r.render(<></>));
    });
});

test("a file found on the phone opens over it, with a Back that returns", async () => {
  await inWindow(true, "/v2", async () => {
    const { reg, log, press } = app();
    const r = createRoot();
    await act(async () => r.render(<V2Route registry={reg} />));
    await settle();
    await act(async () => press.open({ kind: "file", id: "f1" }));
    await settle();
    assert.ok(log.some((l) => l.startsWith("view mount")), log.join());
    // the phone has no box around the page, so the page shows its own; the phone screen under it does not
    assert.ok(log.includes("view shows its own box"), log.join());
    assert.ok(!log.includes("phone shows its own box"));
    const back = find(r.container as unknown as Node, "phone-over-back");
    assert.ok(back);
    // the frame and its Back follow the phone's dark setting (the stub window answers yes to every media question)
    const over = find(r.container as unknown as Node, "phone-over");
    assert.equal((over!.props as Record<string, unknown>)["data-theme"], "dark");
    await act(async () => (back.props as { onClick(): void }).onClick());
    assert.ok(log.includes("view unmount"));
    assert.ok(!log.includes("phone unmount"), "the phone stayed where it was underneath");
    await act(async () => r.render(<></>));
  });
});

test("the bar with Back over a file has the page's own colours, light or dark", async () => {
  for (const theme of ["light", "dark"] as const)
    await inWindow(true, "/v2", async () => {
      const { reg, press } = app();
      const r = createRoot();
      await act(async () => r.render(<RoutedPhone reg={reg} theme={theme} onReady={undefined} first="" onAction={() => undefined} start={undefined} />));
      await settle();
      await act(async () => press.open({ kind: "file", id: "f1" }));
      await settle();
      const over = find(r.container as unknown as Node, "phone-over");
      assert.equal((over?.props as Record<string, unknown>)["data-theme"], theme);
      await act(async () => r.render(<></>));
    });
});

test("the app itself can open the phone and everything a press on it leads to", () => {
  assert.ok(appRegistry.has("phone"));
  for (const kind of ["file", "table", "app", "vault"]) {
    const to = phoneTarget({ kind });
    assert.ok(to && to !== "back" && appRegistry.has(to.surface), kind);
  }
});

test("signing out from the menu reaches the app, which forgets this device's keys", async () => {
  for (const narrow of [false, true])
    await inWindow(narrow, "/v2", async () => {
      const { reg, press } = app();
      let out = 0;
      const r = createRoot();
      await act(async () => r.render(<V2Route registry={reg} onSignOut={() => void out++} />));
      await settle();
      await act(async () => press.act({ type: "signout" }));
      assert.equal(out, 1, narrow ? "phone" : "computer");
      await act(async () => r.render(<></>));
    });
});

test("New space on the phone asks the app for its Add a space screen, from the sheet and from the shell", async () => {
  await inWindow(true, "/v2", async (w) => {
    const { reg, press } = app();
    let added = 0;
    const r = createRoot();
    await act(async () => r.render(<V2Route registry={reg} onAddSpace={() => void added++} />));
    await settle();
    await act(async () => press.open({ kind: "space", view: "new" }));
    await settle();
    assert.equal(added, 1);
    assert.equal(w.path(), "/v2", "the phone does not move to an empty screen");
    await act(async () => r.render(<></>));
  });
});

test("Talk to and Message on the phone's Team page open the chat, and Back is the one you were looking at", async () => {
  for (const kind of ["agent", "person"])
    await inWindow(true, "/v2", async () => {
      const { reg, log, press } = app();
      const r = createRoot();
      await act(async () => r.render(<V2Route registry={reg} />));
      await settle();
      await act(async () => press.open({ kind: "team" }));
      await settle();
      await act(async () => press.over({ kind, id: "x_1", title: "Nora" }));
      await settle();
      assert.equal(log.at(-1), `phone talk ${kind}:x_1`);
      // the phone found the chat: it takes the place of the opening screen
      await act(async () => press.open({ kind: "chat", id: "thr_1", swap: true }));
      assert.equal(log.at(-1), "phone thread c:thr_1");
      await act(async () => press.open({ kind: "back" }));
      await settle();
      assert.equal(log.at(-1), "team mount  x_1");
      await act(async () => r.render(<></>));
    });
});

test("Back from a chat the phone was still finding lets go of it, so Talk to starts again", async () => {
  await inWindow(true, "/v2", async () => {
    const { reg, log, press } = app();
    const r = createRoot();
    await act(async () => r.render(<V2Route registry={reg} />));
    await settle();
    for (let i = 0; i < 2; i++) {
      await act(async () => press.open({ kind: "team" }));
      await settle();
      const seen = log.length;
      await act(async () => press.open({ kind: "agent", id: "x_1" }));
      await settle();
      assert.ok(log.slice(seen).includes("phone talk agent:x_1"), log.slice(seen).join());
      const back = (globalThis as unknown as { history: { back(): void } }).history;
      await act(async () => back.back());
      await settle();
      assert.equal(log.filter((l) => l.startsWith("phone ")).at(-1), "phone home", log.join());
    }
    await act(async () => r.render(<></>));
  });
});

test("one covering screen after another gets a fresh page, so the first one's styles do not stay on it", async () => {
  await inWindow(true, "/v2", async () => {
    const { reg, log, press } = app();
    const r = createRoot();
    await act(async () => r.render(<V2Route registry={reg} />));
    await settle();
    await act(async () => press.open({ kind: "team" }));
    await settle();
    await act(async () => press.over({ kind: "settings", view: "team" }));
    await settle();
    assert.ok(log.includes("settings mount members"), log.join());
    assert.ok(!log.some((l) => l.includes("drawn on the page of")), log.join());
    await act(async () => r.render(<></>));
  });
});

test("Back from a table on the phone tells the tables page to show its list", async () => {
  await inWindow(true, "/v2", async () => {
    const { reg, log, press } = app();
    const r = createRoot();
    await act(async () => r.render(<V2Route registry={reg} />));
    await settle();
    await act(async () => press.open({ kind: "data" }));
    await settle();
    await act(async () => press.over({ kind: "table", id: "t1" }));
    await settle();
    const back = find(r.container as unknown as Node, "phone-over-back");
    assert.ok(back);
    await act(async () => (back.props as { onClick(): void }).onClick());
    await settle();
    assert.equal(log.filter((l) => l.startsWith("data told ")).at(-1), 'data told ""', log.join());
    await act(async () => r.render(<></>));
  });
});

test("Back over a desktop page is the round button the other pages have, not a bare word", async () => {
  await inWindow(true, "/v2/w/tasks", async () => {
    const { reg } = app();
    const r = createRoot();
    await act(async () => r.render(<V2Route registry={reg} />));
    await settle();
    const back = find(r.container as unknown as Node, "phone-over-back")!.props as { "aria-label"?: string; children?: unknown; style: { width?: number; height?: number; borderRadius?: string } };
    assert.equal(back["aria-label"], "Back");
    assert.notEqual(back.children, "Back");
    assert.deepEqual([back.style.width, back.style.height, back.style.borderRadius], [44, 44, "50%"]);
    await act(async () => r.render(<></>));
  });
});

test("Add a goal on the page over the phone goes to the project's chat, which then takes that step's place", async () => {
  await inWindow(true, "/v2", async (w) => {
    const { reg, log, press } = app();
    const r = createRoot();
    await act(async () => r.render(<V2Route registry={reg} />));
    await settle();
    await act(async () => press.open({ kind: "project", id: "prj_1" }));
    await act(async () => press.open({ kind: "goal", id: "prj_1" }));
    await settle();
    await act(async () => press.over({ kind: "project", id: "prj_1", begin: "goal" }));
    assert.deepEqual([log.includes("goal unmount"), log.at(-1)], [true, "phone talk project:prj_1"]);
    await act(async () => press.open({ kind: "thread", id: "prj_1:thr_main", swap: true }));
    assert.equal(w.path(), "/v2/p/prj_1/t/thr_main");
    await act(async () => press.open({ kind: "back" }));
    await settle();
    assert.equal(log.filter((x) => x === "phone talk project:prj_1").length, 1, "Back does not look for the chat again");
    assert.ok(log.at(-1)!.startsWith("goal mount"), log.at(-1));
    await act(async () => r.render(<></>));
  });
});

test("a page over the phone says what failed, offers Try again, and takes the line away when it goes through", async () => {
  await inWindow(true, "/v2", async () => {
    const { reg, press } = app();
    const heard: string[] = [];
    const r = createRoot();
    await act(async () => r.render(<RoutedPhone reg={reg} theme={null} onReady={undefined} first="" onAction={(a) => heard.push(a.type)} start={undefined} />));
    await settle();
    await act(async () => press.open({ kind: "settings" }));
    await settle();
    const root = r.container as unknown as Node;
    const press_ = async (id: string): Promise<void> => act(async () => (find(root, id)!.props as { onClick(): void }).onClick());
    const says = (): string => textOf(find(root, "phone-notice"));
    let tries = 0;
    await act(async () => press.act({ type: "failed", what: "tag", sentence: "Saved, but Vera was not started.", retry: () => void (tries += 1) }));
    assert.ok(says().includes("Saved, but Vera was not started."));
    await act(async () => press.act({ type: "failed", what: "tag", sentence: "Saved, but Otto was not started." }));
    assert.ok(says().includes("Otto was not started") && !says().includes("Vera was not"), "one line, the latest words");
    await press_("phone-notice-reload");
    assert.equal(tries, 1);
    assert.equal(find(root, "phone-notice"), null);
    await act(async () => press.act({ type: "failed", what: "reply", sentence: "Could not send." }));
    await act(async () => press.act({ type: "sent", what: "like" }));
    assert.ok(find(root, "phone-notice"), "something else going through leaves it");
    await act(async () => press.act({ type: "sent", what: "reply" }));
    assert.equal(find(root, "phone-notice"), null);
    await act(async () => press.act({ type: "failed", what: "load" }));
    await press_("phone-notice-close");
    assert.equal(find(root, "phone-notice"), null);
    await act(async () => press.act({ type: "failed", what: "load" }));
    await act(async () => press.open({ kind: "back" }));
    await act(async () => press.open({ kind: "settings" }));
    await settle();
    assert.equal(find(root, "phone-notice"), null, "a line leaves with its page");
    assert.deepEqual(heard, [], "none of it is passed on to the app");
    await act(async () => r.render(<></>));
  });
});

test("a page over the phone can write a request into the phone's chat box", async () => {
  await inWindow(true, "/v2", async (w) => {
    const { reg, log, press } = app();
    const r = createRoot();
    await act(async () => r.render(<V2Route registry={reg} />));
    await settle();
    await act(async () => press.open({ kind: "file", id: "f1" }));
    await settle();
    await act(async () => press.ask("Is my business in it?"));
    await settle();
    assert.equal(w.path(), "/v2");
    assert.ok(log.includes("phone box Is my business in it?"), log.join());
    await act(async () => r.render(<></>));
  });
});
