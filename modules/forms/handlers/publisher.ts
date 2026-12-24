// A public booking page acts for whoever published it, and for nobody more.

import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import type { Level } from "../../../packages/contracts/src/types.ts";
import { fail, str } from "../projections.ts";

export function mayPublisher(ctx: Ctx, publisher: string, action: { perm: string | null; level: Level }, type: "calendar" | "mailbox" | "form", id: string): boolean {
  return ctx.mayAll?.([publisher], action, { type, id }) === true;
}

/** A page that is live is what strangers see, so only somebody who may publish it changes what is on it. An agent is measured by the person it works for: the publisher's own agent may, once the publisher said yes. */
export function mustPublishIfLive(ctx: Ctx, form: Record<string, unknown>): void {
  if (form.state === "published" && !mayPublisher(ctx, ctx.actingFor ?? ctx.principal.id, { perm: "forms.publish", level: "manage" }, "form", str(form.id)))
    fail(ctx, "permission.no_grant", "This page is live. Only somebody who may publish it can change it.");
}

/** A page or person name as it may stand in a mail to a stranger: one line, and nothing that reads as a link or an address. */
export function plain(name: string, instead = "Meeting"): string {
  const unsafe = /[\p{C}\p{Zl}\p{Zp}]|:\/\/|www\.|@|[\p{L}\p{N}-]+\.\p{L}{2,}/u;
  return unsafe.test(name) ? instead : name;
}
