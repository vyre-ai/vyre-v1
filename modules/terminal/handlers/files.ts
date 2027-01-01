// terminal.file.get and terminal.file.put: a file between the person's computer and Vyre. They go to the computer a command would go to, pass the lock a command passes, and keep to the person's
// terminal rules: bringing a file is judged as `cat <path>`, putting one there as `tee <path>`.
import { posix } from "node:path";
import { DIRECT_BYTES, UPLOAD_BYTES } from "../../../lib/file-limits.ts";
import { asPinned, isPinned } from "../../../lib/pinned-files.ts";
import { stillJudged } from "../../../lib/judged-file.ts";
import { mintId } from "../../../lib/ids.ts";
import { lookAtApp } from "../app-look.ts";
import { FileRefused, placeOnComputer, readFromComputer, writeToComputer, type Machine } from "../device-files.ts";
import { needDevice } from "../device-lock.ts";
import { keepYes, takeYes, type KeyCommand } from "../key-allow.ts";
import { actorOf, ensure, entryMatches, hostOf, raise, rulesOf, type TerminalHost, type TermCtx } from "../projections.ts";
import { targetForRun } from "./run-target.ts";

/** How long a file may take to go over. */
const LIMIT_MS = 5 * 60_000;
/** How long a look at an app may take: it answers in well under a second. */
const LOOK_MS = 20_000;

async function theComputer(ctx: TermCtx, computer: string | undefined, agentId: string | undefined): Promise<{ m: Machine; host: TerminalHost }> {
  const person = actorOf(ctx);
  const agent = agentId ?? (ctx.principal.kind === "agent" ? ctx.principal.id : undefined);
  const { deviceId } = await targetForRun(ctx, { host: "device", ...(computer === undefined ? {} : { computer }) }, person, agent);
  await needDevice(ctx, "device", false, deviceId);
  const host = hostOf(ctx);
  const m = host.machine?.({ host: "device", ...(deviceId === undefined ? {} : { deviceId }) }, person);
  if (!m) raise(ctx, "provider.unavailable", "That computer takes no files from here now. It may be off, or need Vyre updated.", { reason: "computer_off" });
  return { m, host };
}

async function onComputer<T>(ctx: TermCtx, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  try {
    return await work(AbortSignal.timeout(LIMIT_MS));
  } catch (e) {
    if (e instanceof FileRefused) return raise(ctx, "validation.precondition_failed", e.message);
    throw e;
  }
}

/** One move of one file, as the person's yes to it is kept: it is not a yes to a command, nor to another file. */
interface Move { direction: "get" | "put"; path: string; computer?: string | undefined; fileId?: string | undefined }
const yesFor = (v: Move): KeyCommand => ({ command: `${v.direction} ${v.path}`, folder: v.fileId, computer: v.computer, on: "file" });

/** A "never" rule stops the move. An "ask first" rule holds an agent's move until the person says yes (terminal.file.allow). */
async function keepRules(ctx: TermCtx, m: Machine, v: Move): Promise<void> {
  ensure(ctx.db);
  const named = v.path.trim();
  const full = await onComputer(ctx, async () => placeOnComputer(m, named));
  // every way the same file can be written, so a rule about one of them is not passed by another
  const clean = posix.normalize(full);
  const forms = [named, full, clean, ...(clean.startsWith(`${m.home}/`) ? [`~${clean.slice(m.home.length)}`] : [])];
  const program = v.direction === "get" ? "cat" : "tee";
  const rules = rulesOf(ctx.db, actorOf(ctx));
  // the whole line is matched, not its parts: a name with ; or | in it is still one name
  const hit = (list: string[]): boolean => list.some((e) => forms.some((f) => entryMatches(e, `${program} ${f}`)));
  if (hit(rules.deny)) raise(ctx, "permission.role_lacks_permission", "A terminal rule of yours never allows that file to be moved.", { reason: "denied_by_rule" });
  if (ctx.principal.kind !== "agent" || !hit(rules.ask)) return;
  const move = { ...v, path: clean };
  if (takeYes(ctx.db, actorOf(ctx), ctx.principal.id, ctx.thread ?? "", yesFor(move), ctx.now())) return;
  if (!ctx.call) raise(ctx, "permission.role_lacks_permission", "Nobody can be asked about this file here, so it was not moved.");
  await ctx.call("terminal.file.allow", { direction: move.direction, path: move.path, ...(move.computer === undefined ? {} : { computer: move.computer }), ...(move.fileId === undefined ? {} : { fileId: move.fileId }) });
}

/** What the Gate holds. After a person's yes it keeps that yes; let through by a rule it keeps nothing. */
export function fileAllow(ctx: TermCtx, a: Move): { next: string } {
  ensure(ctx.db);
  if (ctx.principal.kind !== "agent") raise(ctx, "permission.role_lacks_permission", "Only an agent asks this.");
  if (ctx.approvedBy === undefined) return { next: "Go on." };
  keepYes(ctx.db, actorOf(ctx), ctx.principal.id, ctx.thread ?? "", yesFor(a), ctx.now());
  return { next: "Yes. Move the same file again now." };
}

/** The person's own Files folder, for a file brought over with no folder named. Named here, so every check on the folder sees a real one. */
async function ownFolder(ctx: TermCtx): Promise<string> {
  const { roots } = (await ctx.call!("files.tree", {})) as { roots: { key: string; folderId?: string }[] };
  const own = roots.find((r) => r.key === "personal")?.folderId;
  if (!own) raise(ctx, "validation.precondition_failed", "Your own Files folder could not be found. Name a folder.");
  return own;
}

export async function fileGet(ctx: TermCtx, a: { path: string; computer?: string; folderId?: string; agentId?: string; idempotencyKey?: string }) {
  const { m, host } = await theComputer(ctx, a.computer, a.agentId);
  await keepRules(ctx, m, { direction: "get", path: a.path, computer: a.computer });
  // found before the file is read, so nothing is taken off the computer that has nowhere to go
  const folderId = a.folderId ?? (await ownFolder(ctx));
  const bytes = await onComputer(ctx, (signal) => readFromComputer(m, a.path, UPLOAD_BYTES, signal));
  const name = a.path.trim().replace(/\/+$/, "").split("/").pop()!;
  const key = (step: string) => ({ idempotencyKey: `${a.idempotencyKey ?? mintId("tfg")}:${step}` });
  let content: { base64: string } | { blobId: string };
  if (bytes.byteLength <= DIRECT_BYTES) content = { base64: bytes.toString("base64") };
  else {
    if (!host.putBytes) raise(ctx, "provider.unavailable", "A file this big cannot be filed here.");
    const slot = (await ctx.call!("files.upload_url", { size: bytes.byteLength, ...key("slot") })) as { blobId: string; url: string };
    await host.putBytes(slot.url, bytes);
    content = { blobId: slot.blobId };
  }
  const made = (await ctx.call!("files.create", { folderId, name, content, ...key("file") })) as { file: { fileId: string; name: string } };
  return { fileId: made.file.fileId, name: made.file.name, size: bytes.byteLength };
}

export async function filePut(ctx: TermCtx, a: { fileId: string; path: string; computer?: string; agentId?: string }) {
  const { m } = await theComputer(ctx, a.computer, a.agentId);
  await keepRules(ctx, m, { direction: "put", path: a.path, computer: a.computer, fileId: a.fileId });
  const read = (await ctx.call!("files.read", { fileId: a.fileId, as: "base64" })) as { base64?: string; truncated: boolean };
  if (read.base64 === undefined || read.truncated) raise(ctx, "validation.precondition_failed", "That file is too big to send to the computer.");
  const bytes = Buffer.from(read.base64, "base64");
  if (isPinned(a.fileId)) {
    const now = (await ctx.call!("files.get", { fileId: a.fileId })) as { file: { version: number; name: string } };
    if (!asPinned(a.fileId, now.file.version, now.file.name)) raise(ctx, "validation.precondition_failed", "That file changed after you allowed it, so it was not put there. Ask for it again.");
  }
  if (!stillJudged(a, bytes)) raise(ctx, "validation.precondition_failed", "That file changed while it was being checked, so it was not put there. Try it again.");
  const path = await onComputer(ctx, (signal) => writeToComputer(m, a.path, bytes, signal));
  return { path, size: bytes.byteLength };
}

/** What an app on that computer offers. It only reads, but it is still their computer: the same lock, and a rule about `which <name>` counts. */
export async function appLook(ctx: TermCtx, a: { name?: string; computer?: string; agentId?: string }) {
  const { m } = await theComputer(ctx, a.computer, a.agentId);
  ensure(ctx.db);
  const name = (a.name ?? "").trim();
  if (name.includes("\0")) raise(ctx, "validation.bad_input", "Name the app as the person says it.");
  const rules = rulesOf(ctx.db, actorOf(ctx));
  const hit = (list: string[]): boolean => list.some((e) => entryMatches(e, `which ${name}`.trim()));
  if (hit(rules.deny)) raise(ctx, "permission.role_lacks_permission", "A terminal rule of yours never allows that look.", { reason: "denied_by_rule" });
  if (ctx.principal.kind === "agent" && hit(rules.ask))
    raise(ctx, "permission.role_lacks_permission", "A terminal rule asks the person first here. Use terminal_run, which asks them.", { reason: "asks_first" });
  const text = await lookAtApp(m, name, AbortSignal.timeout(LOOK_MS));
  if (text === "") raise(ctx, "provider.unavailable", "That computer did not answer the look. It may not be a Mac or a Linux computer.");
  return { text };
}
