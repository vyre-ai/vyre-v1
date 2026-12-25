// Handlers for license. They hold no state of their own: the host hands them the Space's license drivers once at boot
// (configureLicense), and the kernel's keeper does the deciding. With no drivers the calls say so in plain words.
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { fail } from "../../../host/src/routes/errors.ts";

export type LicenseState = "none" | "active" | "grace" | "lapsed" | "dev" | "free";

export interface LicenseView {
  state: LicenseState;
  customer: string | null;
  seats: number | null;
  features: readonly string[];
  expiresAt: number | null;
  graceDaysLeft: number | null;
  notice: string | null;
  spaceKey: string;
  lastTry: { at: number; ok: boolean; text: string } | null;
}

/** What the host gives: the same shape host/src/seams/license.ts builds. */
export interface LicenseDrivers {
  view(): LicenseView;
  /** The words shown next to the license about what activation sends. */
  sends: string;
  activate(code: string): Promise<{ ok: true } | { ok: false; offline: boolean; text: string }>;
  install(file: string): { ok: true } | { ok: false; text: string };
}

let drivers: LicenseDrivers | null = null;
/** Wire (or, with null, unwire) the host's license drivers. */
export function configureLicense(d: LicenseDrivers | null): void {
  drivers = d;
}

export type LicenseCtx = Pick<Ctx, "trace"> & Partial<Pick<Ctx, "authorize" | "space" | "emit">>;

function need(ctx: LicenseCtx): LicenseDrivers {
  if (drivers === null)
    throw fail("internal.unavailable", ctx.trace.traceId, { message: "The license is not set up on this server yet. Try again in a moment." });
  return drivers;
}

export async function status(ctx: LicenseCtx, _input: Record<string, unknown>) {
  const d = need(ctx);
  const v = d.view();
  // An upgraded Space's 30 days (grace with no license of its own) are told to the owner and admins only: nobody else is bothered.
  const upgrading = v.state === "grace" && v.customer === null;
  const told = !upgrading || ctx.authorize?.({ perm: "server.update", level: "manage" }, { type: "space", id: ctx.space ?? "" }).effect === "allow";
  return {
    state: v.state,
    ...(v.customer !== null ? { customer: v.customer } : {}),
    ...(v.seats !== null ? { seats: v.seats } : {}),
    features: [...v.features],
    ...(v.expiresAt !== null ? { expiresAt: v.expiresAt } : {}),
    ...(v.graceDaysLeft !== null && told ? { graceDaysLeft: v.graceDaysLeft } : {}),
    ...(v.notice !== null && told ? { notice: v.notice } : {}),
    spaceKey: v.spaceKey,
    sends: d.sends,
    ...(v.lastTry !== null ? { lastTry: v.lastTry } : {}),
  };
}

/** A license was put in: the parts that wait for one hear it (the engine answers the messages that got none). */
function changed(ctx: LicenseCtx, state: LicenseState): { state: LicenseState } {
  ctx.emit?.("license.changed", `space/${ctx.space ?? ""}`, { state });
  return { state };
}

export async function activate(ctx: LicenseCtx, input: { code: string }) {
  const d = need(ctx);
  const r = await d.activate(input.code);
  if (!r.ok) throw fail(r.offline ? "provider.network" : "validation.precondition_failed", ctx.trace.traceId, { message: r.text });
  return changed(ctx, d.view().state);
}

export async function install(ctx: LicenseCtx, input: { file: string }) {
  const d = need(ctx);
  const r = d.install(input.file);
  if (!r.ok) throw fail("validation.precondition_failed", ctx.trace.traceId, { message: r.text });
  return changed(ctx, d.view().state);
}

export const handlers = {
  "license.status": status,
  "license.activate": activate,
  "license.install": install,
};
