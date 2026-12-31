// A waiting mail has nobody in front of it: when the mail service fails it at its time, it waits again, or the one who sent it is told.
import { HostError } from "../../../host/src/routes/errors.ts";
import { nothingLeft } from "../../../kernel/src/idempotency/index.ts";
import { saidNo } from "../../../lib/provider-no.ts";
import { first, num, strOrNull } from "../projections.ts";
import type { Party } from "../projections.ts";
import type { SendCtx, SendIn, SendOut } from "./send.ts";

/** How long a waiting mail that did not leave waits before each further try. */
const WAIT_AGAIN_MS = [5 * 60_000, 30 * 60_000, 2 * 3_600_000];

/** The mail service failed a waiting mail at its time. Only a service that was busy or never reached is asked again. */
export async function couldNotGo(
  ctx: SendCtx,
  input: SendIn,
  c: { to: Party[]; subject: string },
  id: string,
  e: unknown,
  remember: (out: SendOut) => SendOut,
): Promise<SendOut> {
  // anything that stopped it before the provider leaves it queued, and the timer tries the call again
  if (first(ctx.db.all(`SELECT status FROM mail_message WHERE id = ?`, id))?.["status"] !== "failed") throw e;
  const code = e instanceof HostError ? e.error.code : "";
  const unsent = e instanceof HostError && (saidNo(e) || nothingLeft(e));
  const tried = Number(/:try(\d+):due$/.exec(input.idempotencyKey)?.[1] ?? 0);
  const wait = WAIT_AGAIN_MS[tried];
  if (
    unsent &&
    (code === "provider.rate_limited" || nothingLeft(e as HostError)) &&
    wait !== undefined &&
    ctx.schedule
  ) {
    const at = ctx.now() + wait;
    ctx.db.run(
      `UPDATE mail_message SET status = ?, "sentAt" = ?, version = ?, updated_at = ? WHERE id = ?`,
      "queued",
      at,
      num(first(ctx.db.all(`SELECT version FROM mail_message WHERE id = ?`, id)), "version") + 1,
      ctx.now(),
      id,
    );
    const base = input.idempotencyKey.replace(/(:try\d+)?:due$/, "");
    await ctx.schedule(at, "mail.send", {
      ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)),
      idempotencyKey: `${base}:try${tried + 1}:due`,
    });
    return remember({ messageId: id, status: "queued", holdUntil: at, suppressed: [] });
  }
  const to = c.to.map((p) => p.address).join(", ");
  const about = `"${c.subject}" to ${to}`;
  await tellSender(
    ctx,
    id,
    unsent
      ? `Mail not sent: ${about}. The mail service did not take it. Write it again if it is still wanted.`
      : `Mail may or may not have gone out: ${about}. Check with them before you send it again.`,
  );
  // the timer calls once more after the error, and finds its answer here
  remember({ messageId: id, status: "suppressed", suppressed: [], note: "It did not go out." });
  throw e;
}

/** A task for the person who sent it, or whom the agent sent it for. */
async function tellSender(ctx: SendCtx, messageId: string, line: string): Promise<void> {
  const who = first(ctx.db.all(`SELECT * FROM mail_sent_by WHERE "messageId" = ?`, messageId));
  const person = [strOrNull(who, "principal"), strOrNull(who, "actingFor")].find((x) => x?.startsWith("usr_"));
  if (!person) {
    ctx.log.warn("mail: nobody to tell that a waiting mail did not go", { messageId });
    return;
  }
  await ctx
    .call("tasks.create", {
      kind: "work",
      title: line.slice(0, 300),
      assigned: { kind: "person", id: person },
      due: ctx.now(),
      idempotencyKey: `mail-unsent:${messageId}`,
    })
    .catch((e: unknown) =>
      ctx.log.warn("mail: the sender could not be told", {
        messageId,
        error: e instanceof Error ? e.message.slice(0, 200) : "error",
      }),
    );
}
