// The s4 surface tests drive a surface with Playwright's page directly (locator, innerText, evaluate). This opens the surface through the shared harness
// (ui/src/v2/harness/browser.ts) and hands back that page with the few helpers the s4 tests use. The surface root is `.v2` (the harness host).
//   const h = await openSurface(import.meta.dirname, { view: "table", id: "customers" });  await h.ready();  ...  await h.close();
import path from "node:path";
import type { Page } from "playwright-core";
import { closeBrowser, openSurface as openShared, type OpenOptions, type Opened } from "../harness/browser.ts";

export { closeBrowser };

export interface Harness {
  readonly page: Page;
  readonly errors: string[];
  ready(): Promise<void>;
  log(): Promise<Array<{ kind: "action" | "open"; v: Record<string, unknown> }>>;
  acts(): Promise<Array<{ a: string; input: unknown }>>;
  remount(o?: Partial<OpenOptions>): Promise<void>;
  close(): Promise<void>;
}

export async function openSurface(dir: string, o: OpenOptions = {}): Promise<Harness> {
  const mod = path.basename(dir);
  let cur: Opened = await openShared(mod, o);
  const alias = (s: Opened): Promise<unknown> =>
    (s.page as unknown as Page).evaluate(() => {
      const w = window as unknown as { __v2: { surface: unknown } };
      Object.defineProperty(window, "__surface", { get: () => w.__v2.surface, configurable: true });
    });
  await alias(cur);
  (cur.page as unknown as Page).setDefaultTimeout(4000);
  return {
    get page(): Page {
      return cur.page as unknown as Page;
    },
    get errors(): string[] {
      return cur.errors();
    },
    ready: async () => {
      await (cur.page as unknown as Page).waitForSelector(".v2[data-ready], .v2 [data-ready]", { timeout: 8000 });
    },
    log: async () => (await cur.events()).map((e) => (e.action ? { kind: "action" as const, v: e.action } : { kind: "open" as const, v: (e.open ?? {}) as Record<string, unknown> })),
    acts: async () => (await cur.calls()).filter((c) => c.kind === "act").map((c) => ({ a: c.name, input: c.input })),
    remount: async (p = {}) => {
      await cur.close();
      cur = await openShared(mod, { ...o, ...p });
      await alias(cur);
      (cur.page as unknown as Page).setDefaultTimeout(4000);
    },
    close: () => cur.close(),
  };
}
