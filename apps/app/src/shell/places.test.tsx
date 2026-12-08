// The shell registry: every place is registered with a lazy route and a data provider, and draws data from the replica of the open Space, not its loading frame.
// Seeded replicas come from the Home samples (Northwind, a Personal Space) plus one list per other place registered on the same replica.
import { publishProgress } from "../onboarding/store.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import type { ComponentType } from "react";
import { createSampleHomeB } from "./places-fixture/sample-b.ts";
import type { SampleHomeB, Variant } from "./places-fixture/sample-b.ts";
import { PLACES, loaderFor } from "../startup/places.ts";
import { FIRST_LISTS, listItems } from "./providers/first-list.tsx";
import { ShellRuntimeProvider } from "./providers/runtime.tsx";
import type { ShellRuntime, ShellTarget } from "./providers/runtime.tsx";
import { SHELL_PLACES, registerShellPlaces, shellPlace } from "./places.ts";

type Loose = { resolve(cap: string, r: (t: unknown, i: unknown) => unknown): void };

/** The rows each place's first list reads, by capability (the output shape of generated/types.ts). */
const SEED: Record<string, { cap: string; out: unknown }> = {
  chat: {
    cap: "chat.recent",
    out: {
      starred: [{ threadId: "thr_1", kind: "chat", title: "Pruitt retainer thread", unread: 1 }],
      recent: [{ threadId: "thr_2", kind: "channel", title: "Billing room", unread: 0 }],
    },
  },
  mail: {
    cap: "inbox.list_by_contact",
    out: {
      rows: [
        {
          id: "con_1",
          address: "marcus@pruitt.example",
          displayName: "Marcus Pruitt",
          lastPreview: "Thanks, I will sign tonight",
        },
      ],
    },
  },
  records: {
    cap: "views.list",
    out: { views: [{ viewId: "vw_1", type: "client", kind: "table", title: "Active clients" }] },
  },
  files: {
    cap: "files.list",
    out: { files: [{ fileId: "fil_1", name: "Rivera engagement letter.docx", kind: "document" }] },
  },
  sites: { cap: "sites.list", out: { sites: [{ siteId: "sit_1", name: "Northwind website", kind: "site" }] } },
  automations: {
    cap: "automations.list",
    out: { automations: [{ id: "aut_1", name: "Welcome new leads", status: "on" }] },
  },
  vault: { cap: "vault.items.list", out: { items: [{ id: "vlt_1", name: "Stripe restricted key", kind: "api_key" }] } },
  settings: { cap: "settings.pages", out: { pages: [{ key: "profile", title: "Profile", group: "everywhere" }] } },
};

function runtimeFor(
  variant: Variant,
  seed: boolean,
  o: { calendarConnected?: boolean } = {},
): { rt: ShellRuntime; sample: SampleHomeB; opened: ShellTarget[]; urls: string[] } {
  const sample = createSampleHomeB(variant, o);
  const opened: ShellTarget[] = [];
  const urls: string[] = [];
  if (seed)
    for (const { cap, out } of Object.values(SEED)) (sample.replica as unknown as Loose).resolve(cap, () => out);
  const d = sample.data;
  const rt: ShellRuntime = {
    screens: d.screens,
    call: d.call,
    connection: d.connection,
    principals: d.principals,
    recordTitle: d.recordTitle,
    me: d.me,
    clock: d.clock,
    space: {
      id: sample.replica.spaceId,
      kind: variant === "personal" ? "personal" : "team",
      name: sample.extras.space.name,
    },
    assistant: sample.extras.assistant,
    get aiConnected() {
      return sample.extras.aiConnected;
    },
    deferredModules: new Set<string>(),
    isDeferred: () => false,
    calendarConnected: sample.extras.calendarConnected,
    open: (t) => void opened.push(t),
    openUrl: (u) => void urls.push(u),
  };
  return { rt, sample, opened, urls };
}

async function mount(id: string, rt: ShellRuntime | null): Promise<string> {
  const mod = await loaderFor(id)();
  const Place = mod.default as ComponentType<{ place: string }>;
  const tree = <Place place={id} />;
  const out = renderToStaticMarkup(rt ? <ShellRuntimeProvider value={rt}>{tree}</ShellRuntimeProvider> : tree);
  return out.replaceAll("<!-- -->", "");
}

test("eight app places and the standalone Console are registered with lazy routes, and Home is not one of them", () => {
  registerShellPlaces();
  registerShellPlaces();
  assert.deepEqual(
    SHELL_PLACES.filter((p) => p.id !== "console").map((p) => p.label),
    ["Chats", "Inbox", "Records", "Files", "Apps", "Automations", "Vault", "Settings"],
  );
  for (const p of SHELL_PLACES) {
    assert.ok((PLACES as readonly string[]).includes(p.id), `${p.id} is an app route`);
    assert.equal(loaderFor(p.id), p.load, `${p.id} routes to its own loader`);
    assert.ok(p.load() instanceof Promise, `${p.id} loads lazily`);
  }
  assert.equal(shellPlace("vault")?.screens, "vault");
  assert.equal(shellPlace("console")?.screens, "console", "Console has its own authenticated route");
  assert.equal(shellPlace("nowhere"), undefined);
});

test("every place with a first list reads a live query of a generated screen", () => {
  for (const p of SHELL_PLACES) {
    if (p.id === "console") continue;
    const cfg = FIRST_LISTS[p.id];
    assert.ok(cfg, `${p.id} has a first list`);
    const { rt } = runtimeFor("northwind", true);
    const q = rt.screens.query(cfg.screen, cfg.query, cfg.state ?? {});
    assert.equal(q.getSnapshot().status, "ready", `${p.id} reads ${cfg.screen}.${cfg.query} from the replica`);
  }
});

test("each place renders its data from a seeded replica, not its loading frame", async () => {
  registerShellPlaces();
  const { rt } = runtimeFor("northwind", true);
  const titles: Record<string, string> = {
    home: "Send 12 invoices",
    chat: "Pruitt retainer thread",
    mail: "Marcus Pruitt",
    records: "Active clients",
    files: "Rivera engagement letter.docx",
    sites: "Northwind website",
    automations: "Welcome new leads",
    vault: "Stripe restricted key",
    settings: "Profile",
  };
  const firstList = (await import("./providers/first-list.tsx")).default;
  for (const p of SHELL_PLACES) {
    // A place with its own composed layout (providers/<place>.tsx) is tested beside it; this test covers the places still on the first list.
    if ((await p.load()).default !== firstList) continue;
    const out = await mount(p.id, rt);
    assert.ok(out.includes(titles[p.id]!), `${p.id} shows ${titles[p.id]}`);
    assert.ok(!out.includes("-loading"), `${p.id} is not a loading frame`);
    assert.ok(!out.includes('data-testid="place-loading"'), `${p.id} is not the place frame`);
    assert.ok(!out.includes(String.fromCharCode(0x2014)), `${p.id} has no em dash`);
  }
});

test("before the Space's runtime exists a place draws its loading frame, never a blank page", async () => {
  for (const p of SHELL_PLACES) {
    const out = await mount(p.id, null);
    if (p.id === "console") {
      assert.ok(
        out.includes("Opening the Console") && out.includes('data-testid="state-empty"'),
        "Console explains that its authenticated frame is opening",
      );
    } else assert.ok(out.includes("-loading") || out.includes("place-loading"), `${p.id} draws a frame`);
  }
});

test("the standalone Console explains that Personal Spaces need a Team Space", async () => {
  const out = await mount("console", runtimeFor("personal", false).rt);
  assert.ok(out.includes("Needs a Team Space"));
  assert.ok(out.includes('data-testid="state-empty"'));
});

test("a place whose list is empty says so with the shared empty state", async () => {
  const { rt, sample } = runtimeFor("northwind", true);
  (sample.replica as unknown as Loose).resolve("sites.list", () => ({ sites: [] }));
  (sample.replica as unknown as Loose).resolve("forms.list", () => ({ forms: [] }));
  (sample.replica as unknown as Loose).resolve("templates.list", () => ({ templates: [] }));
  const out = await mount("sites", rt);
  // Apps opens on Sites (l-sitesready), so the empty state it shows first is the Sites one
  assert.ok(
    out.includes("No sites yet") && !out.includes("No sites yet."),
    "the title ends without a period, like every empty state",
  );
  assert.ok(!out.includes("Northwind website"));
  assert.deepEqual(listItems({ files: [] }), []);
});

test("list items take a key, a title and a quiet second line from whatever the capability returns", () => {
  assert.deepEqual(
    listItems({
      views: [{ viewId: "a", title: "Active", kind: "table" }],
      other: [
        { id: "b", displayName: "Marcus" },
        { id: "b", name: "dup" },
      ],
    }),
    [
      { key: "a", title: "Active", note: "table" },
      { key: "b", title: "Marcus" },
    ],
  );
  assert.deepEqual(listItems(null), []);
});

test("a first-list read that fails ends the loading frame: not in this version is a calm line, any other failure the shared error state", async () => {
  registerShellPlaces();
  const { rt } = runtimeFor("northwind", true);
  const failing = (error: { message: string; code?: string; traceId?: string }): ShellRuntime => {
    const q = { subscribe: () => () => undefined, getSnapshot: () => ({ status: "loading" as const, error }) };
    return { ...rt, screens: { query: () => q } as unknown as ShellRuntime["screens"] };
  };
  const First = (await import("./providers/first-list.tsx")).default;
  const first = (runtime: ShellRuntime): string =>
    renderToStaticMarkup(
      <ShellRuntimeProvider value={runtime}>
        <First place="sites" />
      </ShellRuntimeProvider>,
    );
  const calm = first(failing({ code: "internal.unavailable", message: "Not in this version yet", traceId: "t1" }));
  assert.ok(
    calm.includes("This is not in this version yet") && !calm.includes("This is not in this version yet."),
    "the calm line is an empty-state title: no full stop",
  );
  assert.ok(
    !calm.includes('data-testid="state-error"') && !calm.includes("Not in this version yet</"),
    "no raw error text",
  );
  const broken = first(failing({ code: "internal.unexpected", message: "boom", traceId: "t2" }));
  assert.ok(broken.includes('data-testid="state-error"'));
  assert.ok(broken.includes("Couldn&#x27;t load Apps") || broken.includes("Couldn't load Apps"));
  assert.ok(!first(rt).includes("place-sites-failed"), "a healthy read is not the failed frame");
});
