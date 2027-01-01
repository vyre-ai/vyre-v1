// Where the connector panels meet the screen: the buttons at the top of the list, the panel that is open, and the part of one connector's page.
import { accountsPanel } from "./accounts.ts";
import { addPanel } from "./add.ts";
import { acts, button, type Host, type Panel } from "./host.ts";
import { managePanel } from "./manage.ts";
import { rulesPanel } from "./rules.ts";
import { sitesPanel } from "./sites.ts";

const PANELS: Record<string, (h: Host) => Panel> = { "x.add": addPanel, "x.apps": accountsPanel, "x.sites": sitesPanel, "x.rules": rulesPanel };

export interface Connect {
  /** A panel or a confirmation is up: a change elsewhere must not draw over what is being typed */
  busy(): boolean;
  /** Its own page, over the list; "" when none is open */
  page(): string;
  /** The buttons above the list */
  bar(admin: boolean): string;
  /** The part of the connector page `id` */
  item(id: string): string;
  /** The connector page now open (null for any other place) */
  show(id: string | null): Promise<void>;
  open(a: string): Promise<void>;
  press(a: string, id: string | undefined, v: string | undefined): Promise<void>;
  input(name: string, value: string): void;
  fail(sentence: string): void;
  close(): void;
}

export function connect(h: Host, removed: () => Promise<void>): Connect {
  let panel: Panel | null = null;
  let part: { id: string; panel: Panel } | null = null;
  const active = (): Panel | null => panel ?? part?.panel ?? null;
  // one press at a time, so a second press cannot add or connect the same thing twice
  let working = false;

  const self: Connect = {
    busy: () => panel !== null,
    page: () => (panel ? `<button class="bk" data-a="x.close">All skills and connectors</button>${panel.html()}` : ""),
    bar: (admin) => acts(button("x.add", "Add a skill or connector", { cls: "pri" }), button("x.apps", "Connected apps"), button("x.sites", "Browser sites"), admin ? button("x.rules", "Rules for the Space") : ""),
    item: (id) => (part?.id === id ? part.panel.html() : ""),
    async show(id) {
      if (!id) { part = null; return; }
      if (part?.id === id) return;
      part = { id, panel: managePanel(h, id, removed) };
      // a part that cannot be read leaves the page as it was, and is read again on the next visit
      await part.panel.load().then(undefined, () => { part = null; });
    },
    async open(a) {
      const make = PANELS[a];
      if (!make) return;
      panel = make(h);
      await panel.load();
    },
    async press(a, id, v) {
      if (a === "x.close") { panel = null; return; }
      if (PANELS[a]) return self.open(a);
      if (working) return;
      working = true;
      try { await active()?.press(a, id, v); } finally { working = false; }
    },
    input: (name, value) => active()?.input(name, value),
    fail: (sentence) => { const p = active(); if (p) p.msg = sentence; },
    close: () => { panel = null; },
  };
  return self;
}
