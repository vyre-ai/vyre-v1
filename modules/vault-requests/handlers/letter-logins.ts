// "Save the logins from that letter": the call names the letter, the server reads it and saves each login in the own Vault of the person who asked, for the site in the same letter.
// No password is ever in the call, in the answer or in an error. The host runs it as the person after their yes (host/src/runs-as-person.ts), once `mayLetterLogins` found that the agent may read that letter itself.
import { exactHost } from "../../../lib/exact-host.ts";
import { besideLogin, HIDDEN, hideLogins, loginsIn, passwordsIn, sitesIn } from "../../../lib/letter-logins.ts";
import { htmlToText } from "../../../lib/mail-parse.ts";
import { visibleText } from "../../../lib/visible-text.ts";
import { toVyreError } from "../../../host/src/routes/errors.ts";
import { raise } from "../projections.ts";
import type { VaultReqCtx } from "../projections.ts";
import { ownMine } from "./request.ts";

const MOST = 50;
const NO_LETTER = "That letter is not there.";

export interface LetterLoginsInput {
  messageId: string;
  login?: { n: number; site: string; user: string };
}
interface Named {
  site: string;
  user: string;
}

interface Letter {
  text: string;
  subject: string;
  from: string;
}
interface Plan {
  save: (Named & { password: string })[];
  unclear: { n: number; site?: string; user?: string; byHand?: boolean }[];
}

/** The letter. One that is closed answers like one that never was. */
async function readLetter(ctx: VaultReqCtx, messageId: string): Promise<Letter> {
  let got: { text?: unknown; html?: unknown; message?: { subject?: unknown; from?: { address?: unknown } } };
  try {
    got = (await ctx.call("mail.message.get", { messageId })) as typeof got;
  } catch (e) {
    const { code } = toVyreError(e, ctx.trace.traceId).error;
    if (code.startsWith("permission.") || code === "validation.not_found") return raise(ctx.trace.traceId, "validation.not_found", NO_LETTER);
    throw e;
  }
  const text = typeof got.text === "string" ? got.text : "";
  return {
    text: text.trim() !== "" ? text : typeof got.html === "string" ? htmlToText(got.html) : "",
    subject: String(got.message?.subject ?? ""),
    from: String(got.message?.from?.address ?? ""),
  };
}

/** What a yes would save, decided whole before anything is saved: the card and the saving both read this. */
function planOf(ctx: VaultReqCtx, input: LetterLoginsInput, text: string): Plan {
  const refuse = (why: string): never => raise(ctx.trace.traceId, "validation.bad_input", why);
  const found = loginsIn(text).slice(0, MOST);
  if (found.length === 0) raise(ctx.trace.traceId, "validation.not_found", "No login was found in that letter.");
  if (input.login) {
    const { n, user } = input.login;
    const site = input.login.site.trim().toLowerCase();
    const it = found[n - 1];
    if (!it || !it.clear) return refuse("There is no password with that number that can be saved from here. The person adds it by hand.");
    if (it.sure) return refuse("That login is plain in the letter. Call again without login, and it is saved as the letter says it.");
    // what the person presses for must stand beside that password: an agent cannot bring a site or a name of its own, or those of another login
    const beside = besideLogin(text, n);
    const words = new Set(beside.split(/\s+/).flatMap((w) => [w, ...w.split(/[:=/|,;<>()"]+/)]).map((w) => w.replace(/^[*_]+|[*_.]+$/g, "")));
    const another = found.some((o) => o.sure && o.site === site && o.user === user);
    if (another || !exactHost(site) || !sitesIn(beside).includes(site) || !/^[^\s\p{C}]{1,200}$/u.test(user) || !words.has(user) || user.includes(it.password))
      return refuse("That does not match the letter. Give a site and a user name that both stand beside that password in the letter.");
    return { save: [{ site, user, password: it.password }], unclear: [] };
  }
  const plan: Plan = { save: [], unclear: [] };
  found.forEach(({ site, user, password, sure, clear }, i) => {
    if (sure && site !== null && user !== null && exactHost(site)) {
      if (!plan.save.some((s) => s.site === site && s.user === user)) plan.save.push({ site, user, password });
    } else plan.unclear.push({ n: i + 1, ...(site ? { site } : {}), ...(user && !user.includes(password) ? { user } : {}), ...(clear ? {} : { byHand: true }) });
  });
  if (plan.save.length === 0)
    refuse(
      found.some((l) => l.clear)
        ? "No login in that letter says its site, user name and password plainly. Work out the site and the user name of one from the letter and call again with login; n is its place in the letter, from 1."
        : "The password in that letter is not plain enough to save from here. The person adds it by hand.",
    );
  return plan;
}

/** The question on the card: which logins, for which sites, from whose letter. Never a password. */
function sayPlan({ save, unclear }: Plan, letter: Letter): string {
  const passwords = passwordsIn(letter.text);
  const clean = (s: string, max: number): string => visibleText(passwords.reduce((t, p) => t.replaceAll(p, HIDDEN), hideLogins(s)), max);
  const which = save.map((l) => `${clean(l.site, 253)} (${clean(l.user, 200)})`).join(", ");
  const left = unclear.length > 0 ? ` ${unclear.length} more in it ${unclear.length === 1 ? "is" : "are"} not plain and will not be saved.` : "";
  return `Save ${save.length === 1 ? "this login" : `these ${save.length} logins`} in your own Vault: ${which}. From the letter "${clean(letter.subject, 80)}" by ${clean(letter.from, 100)}.${left}`;
}

const onlyPerson = (ctx: VaultReqCtx): void => {
  if (ctx.principal.kind !== "person") raise(ctx.trace.traceId, "permission.no_grant", "Only the person whose Vault it is can save these.");
};

/** Before a yes is asked for or used: the caller may read this letter, only its person can say yes, and there is something to save. */
export async function mayLetterLogins(ctx: VaultReqCtx, input: LetterLoginsInput): Promise<{ says: string }> {
  const letter = await readLetter(ctx, input.messageId);
  onlyPerson(ctx);
  return { says: sayPlan(planOf(ctx, input, letter.text), letter) };
}

export async function letterLoginsSave(ctx: VaultReqCtx, input: LetterLoginsInput) {
  onlyPerson(ctx);
  const { save, unclear } = planOf(ctx, input, (await readLetter(ctx, input.messageId)).text);
  const saved: (Named & { itemId: string; handle: string; fields: string[] })[] = [];
  const already: Named[] = [];
  const folderId = await ownMine(ctx, { id: input.messageId }, undefined);
  for (const [i, { site, user, password }] of save.entries()) {
    const name = `${site} ${user}`.slice(0, 200);
    try {
      const { item } = (await ctx.call("vault.item.put", {
        folderId,
        name,
        kind: "login",
        fields: [
          { key: "username", value: user, secret: false },
          { key: "password", value: password, secret: true },
        ],
        allowedHosts: [site],
        idempotencyKey: `letter:${ctx.trace.traceId}:${i}`,
      })) as { item: { id: string; handle: string; fieldKeys: string[] } };
      saved.push({ itemId: item.id, handle: item.handle, site, user, fields: item.fieldKeys });
    } catch (e) {
      // one of that name is there: it is left as it is, and nobody is told that it holds this password
      if (toVyreError(e, ctx.trace.traceId).error.code !== "validation.duplicate") throw e;
      already.push({ site, user });
    }
  }
  return { saved, already, unclear };
}
