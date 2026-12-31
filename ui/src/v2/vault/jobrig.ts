// A mounted Vault for tests of its jobs (edit, import, export): the sample page, one item whose facts the test says, and a record of every action, copy and picked file.
import { FakeEl, flush } from "./fakedom.ts";
import { mount } from "./index.ts";
import { createSampleData } from "./sample.ts";
import type { SurfaceCtx } from "../surface.ts";

export interface RigOptions {
  may?: { reveal: boolean; change: boolean; delete: boolean };
  fields?: { key: string; secret: boolean }[];
  /** what an action answers; undefined falls back to the sample */
  answer?: (a: string, input: Record<string, unknown>) => unknown;
  /** what a read answers; undefined falls back to the sample */
  read?: (q: string) => unknown;
  files?: File[] | null;
  noCopy?: boolean;
  noPick?: boolean;
}

export async function jobRig(o: RigOptions = {}) {
  const base = createSampleData();
  const acts: { a: string; input: Record<string, unknown> }[] = [];
  const copied: string[] = [];
  const picks: unknown[] = [];
  const fields = o.fields ?? [{ key: "password", secret: true }];
  const data: SurfaceCtx["data"] = {
    ...base,
    get: async (q, i) => {
      const said = o.read?.(q);
      if (said !== undefined) return said;
      return q === "vault.item" ? { may: o.may ?? { reveal: true, change: true, delete: true }, fields, folderId: "vfd_1" } : base.get(q, i);
    },
    act: async (a, input) => {
      acts.push({ a, input: input as Record<string, unknown> });
      const said = o.answer?.(a, input as Record<string, unknown>);
      return said !== undefined ? said : base.act(a, input);
    },
  };
  const el = new FakeEl();
  const ctx: SurfaceCtx = {
    view: "vault", theme: "light", now: () => 0, later: () => () => {}, start: [], data, onAction: () => {}, onOpen: () => {},
    ...(o.noCopy ? {} : { copy: async (t: string | Promise<string>) => { copied.push(await t); } }),
    ...(o.noPick ? {} : { pickFile: async (want: unknown) => { picks.push(want); return o.files ?? null; } }),
  };
  const surface = mount(el as unknown as HTMLElement, ctx);
  await flush();
  const press = async (a: string, id?: string, k?: string) => { el.pressData({ a, id, k }); await flush(); };
  /** The names of the actions sent, without the housekeeping the page does on its own */
  const sent = () => acts.filter((x) => x.a !== "vault.discard");
  return { el, surface, press, sent, copied, picks };
}
