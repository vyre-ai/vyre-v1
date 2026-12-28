// An agent's look at a page it wrote itself (guard's conditions, beta 22). The page's folder is read from the agent's own computer, as the agent or the person it works for, and shown in a throwaway
// browser with no network and no sign-ins (images/space-browser/browserd/preview.ts). The agent reaches it with the ordinary browser tools and the tab id "preview".
import { ensure, needTeam, raise } from "../projections.ts";
import type { CompCtx } from "../projections.ts";
import { spaceBrowser } from "./port.ts";

export const PREVIEW_TAB = "preview";

/** The daemon's way to the files in an agent's workspace (terminal.page_files), bound once both modules are loaded. */
export type PageReader = (a: { agentId: string; person: string; path: string }) => Promise<{ files: Record<string, string>; entry: string }>;
let reader: PageReader | null = null;
export function bindPageReader(f: PageReader | null): void {
  reader = f;
}

/** The previews each chat opened, so they end with its turn. */
const open = new Map<string, Set<string>>();

/** An address that names a file in the agent's computer, not a web page. */
export function pagePath(url: string): string | null {
  if (url.startsWith("file://")) {
    try {
      return decodeURIComponent(new URL(url).pathname);
    } catch {
      return null;
    }
  }
  return /^(\/(?!\/)|~\/|\.\/)/.test(url) || /^[^:?#]+\.html?$/i.test(url) ? url : null;
}

type Where = { computerId?: unknown; inMyChrome?: unknown };

/** One preview per agent, person and chat: nobody else's call can name it. */
function mine(ctx: CompCtx, input: Where): { key: string; thread: string; browser: NonNullable<ReturnType<typeof spaceBrowser>> } {
  ensure(ctx.db);
  needTeam(ctx);
  const browser = spaceBrowser();
  if (ctx.principal.kind !== "agent" || !ctx.thread)
    raise(ctx, "validation.bad_input", "Only an agent at work in a chat can look at a page from its own files.");
  if (input.computerId !== undefined || input.inMyChrome === true)
    raise(ctx, "validation.bad_input", "A page from your own files is shown in a private preview, not on a computer you name or in someone's Chrome.");
  if (!browser?.pageTool) raise(ctx, "provider.unavailable", "There is no browser here that can show a page from your files.");
  return { key: `${ctx.principal.id}|${ctx.actingFor ?? ""}|${ctx.thread}`, thread: ctx.thread, browser };
}

function refused(ctx: CompCtx, e: unknown): never {
  const host = (e as { error?: { code?: unknown; message?: unknown; details?: Record<string, unknown> } }).error;
  if (host && typeof host.message === "string")
    raise(ctx, host.code === "validation.bad_input" ? "validation.bad_input" : "provider.unavailable", host.message, host.details);
  const code = (e as { code?: unknown }).code;
  if ((code === "bad_input" || code === "not_found") && e instanceof Error) raise(ctx, "validation.bad_input", e.message);
  raise(ctx, "provider.unavailable", "The page preview did not answer. Try again.");
}

/** One browser tool on the page already shown, or with `page`, the page shown anew. */
export async function onPreview(
  ctx: CompCtx,
  input: Where,
  tool: string,
  args: Record<string, unknown>,
  page?: { path: string },
): Promise<Record<string, unknown>> {
  const { key, thread, browser } = mine(ctx, input);
  const { tabId: _tab, ...rest } = args;
  const ended = (): boolean => !open.get(thread)?.has(key);
  const over = (): never => raise(ctx, "validation.bad_input", "The turn ended before the page opened.");
  try {
    let shown: { files: Record<string, string>; entry: string } | undefined;
    if (page) {
      if (!reader) raise(ctx, "provider.unavailable", "This agent has no computer of its own here, so it can not look at a page.");
      open.set(thread, (open.get(thread) ?? new Set()).add(key)); // before the work, so a turn that ends meanwhile is seen
      shown = await reader({ agentId: ctx.principal.id, person: ctx.actingFor ?? "", path: page.path });
      if (ended()) over();
    }
    const out = await browser.pageTool!({ key, tool, args: rest, timeoutMs: 60_000, ...shown });
    if (page && ended()) {
      await browser.pageEnd?.(key);
      over();
    }
    return { ...out, tabId: PREVIEW_TAB };
  } catch (e) {
    if ((e as { name?: unknown }).name === "HostError") throw e;
    return refused(ctx, e);
  }
}

/** The chat's turn is over or stopped: its previews close. The browser also closes them by itself after quiet minutes and when it restarts. */
export async function endPreviews(thread: string, warn: (message: string, more: Record<string, unknown>) => void = () => {}): Promise<void> {
  const keys = open.get(thread);
  if (!keys) return;
  open.delete(thread);
  // a browser that does not answer now still closes itself after quiet minutes
  for (const key of keys) await spaceBrowser()?.pageEnd?.(key).catch((e: unknown) => warn("a page preview did not close", { error: e instanceof Error ? e.message : String(e) }));
}
