// What came in through one form: its answers, or a booking page's bookings. Each row opens the record it made.
import { clockIn, dateIn, deviceZone } from "../../../../lib/zones.ts";
import { ago } from "../ago.ts";
import { esc } from "../esc.ts";
import { shape } from "../shape.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { Form } from "./queries.ts";

interface Entry {
  recordId: string;
  /** when it was sent, or when the meeting starts */
  at: number;
  endsAt?: number;
  cancelled?: boolean;
}

const FIRST = 5;
const MORE = 20;
const AT_ONCE = 500;

/** Bookings to come, soonest first; then the ones gone by and the cancelled, newest first. */
const byWhen = (rows: readonly Entry[], now: number): Entry[] => {
  const ahead = (e: Entry): boolean => !e.cancelled && (e.endsAt ?? e.at) >= now;
  return [...rows.filter(ahead).sort((a, b) => a.at - b.at), ...rows.filter((e) => !ahead(e)).sort((a, b) => b.at - a.at)];
};

export function entries(redraw: () => void) {
  let of: Form | null = null;
  let rows: Entry[] | null = null;
  let total = 0;
  let failed = false;
  let shown = FIRST;
  /** A record's name; null when it is gone or not the person's to see. */
  let names = new Map<string, string | null>();
  let asked = 0;

  const readNames = async (ctx: SurfaceCtx, form: Form, mine: number): Promise<void> => {
    const ids = [...new Set((rows ?? []).slice(0, shown).map((e) => e.recordId))].filter((id) => !names.has(id));
    if (!ids.length) return;
    const title = ((await ctx.data.get("forms.titlekey", { type: form.recordType })) as string | null) ?? "name";
    for (let i = 0; i < ids.length; i += 100) {
      const some = ids.slice(i, i + 100);
      const got = (await ctx.data.get("forms.records", { type: form.recordType, ids: some })) as { id: string; fields: Record<string, unknown> }[] | null;
      if (mine !== asked) return;
      for (const id of some) names.set(id, null);
      for (const r of got ?? []) {
        const v = r.fields[title];
        names.set(r.id, typeof v === "string" && v.trim() ? v : typeof v === "number" ? String(v) : "No name");
      }
    }
  };

  const read = async (ctx: SurfaceCtx, form: Form): Promise<void> => {
    if (of?.formId !== form.formId) {
      rows = null;
      shown = FIRST;
      names = new Map();
    }
    of = form;
    failed = false;
    const mine = ++asked;
    const booking = form.kind === "booking";
    const q = booking ? "forms.bookings" : "forms.answers";
    type Page = { rows?: Entry[]; bookings?: { recordId: string; startsAt: number; endsAt: number; state: string }[]; total: number } | null;
    try {
      let got = (await ctx.data.get(q, { formId: form.formId, limit: AT_ONCE })) as Page;
      // bookings are kept oldest first: past one page, the newest are the ones to read
      if (booking && got && got.total > AT_ONCE) got = (await ctx.data.get(q, { formId: form.formId, limit: AT_ONCE, cursor: String(got.total - AT_ONCE) })) as Page;
      if (mine !== asked) return;
      total = got?.total ?? 0;
      rows = booking
        ? byWhen((got?.bookings ?? []).map((b) => ({ recordId: b.recordId, at: b.startsAt, endsAt: b.endsAt, cancelled: b.state === "cancelled" })), ctx.now())
        : [...(got?.rows ?? [])];
      await readNames(ctx, form, mine);
    } catch {
      if (mine !== asked) return;
      failed = true;
    }
    redraw();
  };

  return {
    read,
    clear(): void {
      asked++;
      of = null;
      rows = null;
      failed = false;
    },
    retry(ctx: SurfaceCtx): void {
      if (!of) return;
      const form = of;
      failed = false;
      rows = null;
      redraw();
      void read(ctx, form);
    },
    more(ctx: SurfaceCtx): void {
      const form = of;
      if (!form) return;
      shown += MORE;
      const mine = asked;
      void readNames(ctx, form, mine).then(redraw, () => {
        failed = true;
        redraw();
      });
    },
    /** Nothing at all for a form nobody could have answered yet. */
    html(now: number): string {
      const f = of;
      if (!f || (!f.submissions && f.state === "draft")) return "";
      const booking = f.kind === "booking";
      const head = `<h2>${booking ? "Bookings" : "Answers"}</h2>`;
      if (failed) return `${head}<p class="fm-err" role="alert">${booking ? "Bookings" : "Answers"} could not be read. <button class="fm-w" data-a="rows">Try again</button></p>`;
      if (!rows) return head + shape("rows", 3);
      if (!rows.length) return `${head}<p class="fm-q">${booking ? "No bookings yet." : "No answers yet."}</p>`;
      const zone = deviceZone();
      const list = rows.slice(0, shown).map((e) => {
        const name = names.get(e.recordId);
        if (name === undefined) return "";
        const when = booking ? `${dateIn(e.at, zone, now)}, ${clockIn(e.at, zone)}` : ago(e.at, now);
        const words = `<span class="fm-t"><b>${esc(name ?? "A record you cannot open")}</b><span>${esc(when)}</span></span>${e.cancelled ? `<em class="fm-state">Cancelled</em>` : ""}`;
        return name === null ? `<li><div class="fm-row">${words}</div></li>` : `<li><button class="fm-row" data-a="entry" data-id="${esc(e.recordId)}">${words}</button></li>`;
      });
      const left = Math.min(total, rows.length) - shown;
      const more = left > 0 ? `<button class="fm-w" data-a="morerows">Show more</button>` : total > rows.length && shown >= rows.length ? `<p class="fm-q">Showing the newest ${rows.length.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}.</p>` : "";
      return `${head}<ul class="fm-list">${list.join("")}</ul>${more}`;
    },
  };
}
