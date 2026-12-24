// The one line about signing on a thing that can be signed: send it, who it waits for, remind, cancel, the signed copy. The file page and the contact page put the same line in their own place.
import { deviceZone, offsetMinAt } from "../../../../lib/zones.ts";
import type { SurfaceCtx } from "../surface.ts";
import { closestEl, esc as E, setMarkup } from "../view/dom.ts";
import { current, envelopeOf, first, isOpen, sentOf, statusLine } from "./model.ts";
import type { Envelope, SignerView } from "./model.ts";
import type { SignRow } from "./calls.ts";
import { draftFrom, freshDraft, linkOrigin, sentenceOf } from "./draft.ts";
import type { Draft } from "./draft.ts";
import { openLinkSheet, openSendSheet } from "./sheet.ts";
import type { Sheet } from "./sheet.ts";

export interface SignStrip {
  /** The line itself. The page that shows it puts it back after it draws. */
  node: HTMLElement;
  unmount(): void;
}

/** Whose turn it is now: still to sign, with nobody earlier in the order still to sign. */
const turnOf = (e: Envelope): SignerView[] => {
  const left = e.signers.filter((s) => s.state === "sent" || s.state === "viewed");
  const now = Math.min(...left.map((s) => s.order ?? 1));
  return left.filter((s) => (s.order ?? 1) === now);
};

export function mountStrip(host: HTMLElement, getCtx: () => SurfaceCtx, of: { fileId: string; name: string; recordId?: string }): SignStrip {
  const node = document.createElement("div");
  node.className = "v2-sign sgn-at";
  let env: Envelope | null = null;
  let builtIn = true;
  let ready = false;
  let gone = false;
  let asking = false;
  let busy = false;
  let error = "";
  let lost = "";
  let draft: Draft | null = null;
  let sheet: Sheet | null = null;
  let stops: (() => void)[] = [];
  let following = "";
  let stopStatus = (): void => undefined;

  const b = (a: string, text: string, n = 0): string => `<button type="button" class="w" data-g="${a}" data-n="${n}">${E(text)}</button>`;
  const body = (): string => {
    if (lost) return `<span class="tone-bad" role="alert">${E(lost)}</span> ${b("retry", "Try again")}`;
    if (!ready) return "";
    if (!env) return b("send", "Send for signature");
    const now = getCtx().now();
    const line = statusLine(env, now, offsetMinAt(env.at ?? now, deviceZone()));
    const note = env.state === "declined" && env.declinedReason ? `“${env.declinedReason}”` : line.note;
    const says = `<span class="tone-${line.tone}">${E(line.label)}</span>${note ? `<span class="grey">${E(note)}</span>` : ""}`;
    if (asking) return `<span>Nobody can sign it after this.</span>${b("keep", "Keep it")}${b("stop", "Cancel the request")}`;
    // waiting for a yes: that is answered where the question is, not here
    if (env.state === "approval") return says;
    const turn = builtIn ? turnOf(env) : [];
    const acts = isOpen(env)
      ? turn.map((s) => b("remind", turn.length > 1 ? `Remind ${first(s.name)}` : "Remind", s.index)).join("") + b("cancel", "Cancel")
      : (env.signedFileId ? b("signed", "Open signed copy") : "") + b("again", "Send again");
    return says + acts;
  };
  const paint = (): void => {
    const at = document.activeElement;
    const had = at instanceof HTMLElement && node.contains(at) ? at.dataset : null;
    setMarkup(node, body() + (error ? `<span class="tone-bad" role="alert">${E(error)}</span>` : ""));
    if (!had) return;
    const same = Array.from(node.querySelectorAll<HTMLElement>("[data-g]"));
    (same.find((x) => x.dataset["g"] === had["g"] && x.dataset["n"] === had["n"]) ?? same[0])?.focus();
  };

  const show = (row: SignRow | null, status: Record<string, unknown> | null): void => {
    const was = env;
    builtIn = (row?.provider ?? "vyre") === "vyre";
    env = row ? envelopeOf({ ...row, ...status }) : null;
    if (env?.id !== was?.id || !env || !isOpen(env)) asking = false;
    ready = true;
    lost = "";
    paint();
  };
  const follow = (rows: unknown): void => {
    if (gone) return;
    const list = (Array.isArray(rows) ? rows : []) as SignRow[];
    const id = current(list.flatMap((r) => envelopeOf(r) ?? []))?.id;
    const row = list.find((r) => r.envelopeId === id) ?? null;
    if (!row) {
      stopStatus();
      following = "";
      return show(null, null);
    }
    // the list has no names and does not change when one of two people signs, so the request itself is followed too
    const key = JSON.stringify(row);
    if (following === key) return;
    following = key;
    stopStatus();
    const { data } = getCtx();
    const put = (v: unknown): void => {
      if (!gone && following === key) show(row, v as Record<string, unknown> | null);
    };
    const stop = data.watch("sign.status", { id: row.envelopeId }, put);
    stopStatus = stop;
    // a request whose people cannot be read still says how it stands
    void data.get("sign.status", { id: row.envelopeId }).then(put, () => put(null));
  };
  const load = async (): Promise<void> => {
    const { data } = getCtx();
    let rows: unknown;
    try {
      rows = await data.get("sign.list", { fileId: of.fileId });
    } catch (e) {
      const code = (e as { code?: string } | null)?.code ?? "";
      if (gone || !/^(network|internal|provider|rate)/.test(code)) return; // someone who may not read requests sees no line
      lost = sentenceOf(e);
      return paint();
    }
    if (gone || rows === null) return;
    follow(rows);
    stops.push(data.watch("sign.list", { fileId: of.fileId }, follow));
  };

  const closed = (): void => {
    sheet = null;
    if (draft?.sent) draft = null;
    if (!gone) node.querySelector<HTMLElement>("[data-g]")?.focus();
  };
  const act = async (run: () => Promise<void>): Promise<void> => {
    if (busy) return;
    busy = true;
    error = "";
    try {
      await run();
    } catch (e) {
      error = sentenceOf(e);
    }
    busy = false;
    if (!gone) paint();
  };
  const press = (a: string, n: number): void => {
    const ctx = getCtx();
    const e = env;
    if (a === "retry") return void load();
    if (a === "send" || a === "again") {
      draft ??= a === "again" && e ? draftFrom(e) : freshDraft();
      sheet ??= openSendSheet(host, ctx, of, draft, closed);
    } else if (a === "cancel" || a === "keep") {
      asking = a === "cancel";
      paint();
    } else if (!e) return;
    else if (a === "signed" && e.signedFileId) ctx.onOpen({ kind: "file", id: e.signedFileId });
    else if (a === "remind")
      void act(async () => {
        const sent = sentOf(await ctx.data.act("sign.remind", { envelopeId: e.id, signer: n }), linkOrigin());
        if (sent && !gone) sheet ??= openLinkSheet(host, ctx, sent, closed);
      });
    else if (a === "stop")
      void act(async () => {
        await ctx.data.act("sign.cancel", { envelopeId: e.id });
        asking = false;
      });
  };
  node.addEventListener("click", (e) => {
    const t = closestEl(e.target, "[data-g]");
    if (t) press(t.dataset["g"] ?? "", Number(t.dataset["n"]));
  });
  void load();

  return {
    node,
    unmount(): void {
      gone = true;
      stopStatus();
      stops.forEach((s) => s());
      stops = [];
      sheet?.close();
      node.remove();
    },
  };
}
