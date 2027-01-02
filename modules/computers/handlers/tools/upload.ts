// chrome_upload: put a Vyre file into a web page's upload box. The agent names a file by its id and never a path: the bytes are read through Files as the agent, so its rights and what is hidden from AI
// hold as for any read that sends. Sending a file to a website is outward: the Gate asks first (manifest), pins the file as the person saw it, and the browser refuses a page on another site than the one asked about.
import { noEffect } from "../../../../kernel/src/idempotency/index.ts";
import { HostError } from "../../../../host/src/routes/errors.ts";
import { raise } from "../../projections.ts";
import type { CompCtx } from "../../projections.ts";
import { call, clip, defined, prepare, shape } from "./common.ts";
import type { ToolAnswer, ToolSpec } from "./common.ts";

const MAX_BYTES = 10_000_000;
const CHUNK = 200_000;
/** What the browser refuses without having touched the page: no key is spent, and the same approved upload may be asked again. */
const NOTHING_DONE = new Set(["not_found", "bad_input", "paused"]);

export interface UploadInput {
  computerId?: string | undefined;
  tabId?: string | undefined;
  ref?: string | undefined;
  fileId: string;
  site: string;
}

const marked = (e: unknown): never => {
  throw e instanceof HostError ? noEffect(e) : e;
};

async function fileBytes(ctx: CompCtx, fileId: string): Promise<{ name: string; mime: string; data: string }> {
  const { file } = (await ctx.call("files.get", { fileId })) as { file: { name: string; mime?: string; size?: number } };
  if ((file.size ?? 0) > MAX_BYTES)
    raise(ctx, "validation.too_large", "That file is over 10 MB, too large to upload from here. Make a smaller copy, or ask the person to attach it.");
  const parts: Buffer[] = [];
  let got = 0;
  let mime = file.mime ?? "application/octet-stream";
  for (;;) {
    const r = (await ctx.call("files.read", { fileId, as: "base64", offset: got, length: CHUNK })) as { base64?: string; mime?: string; size: number };
    const part = Buffer.from(r.base64 ?? "", "base64");
    parts.push(part);
    got += part.length;
    mime = r.mime || mime;
    if (got > MAX_BYTES) raise(ctx, "validation.too_large", "That file is over 10 MB, too large to upload from here.");
    if (part.length === 0 || got >= r.size) break;
  }
  return { name: file.name, mime, data: Buffer.concat(parts).toString("base64") };
}

export async function upload(ctx: CompCtx, input: UploadInput): Promise<ToolAnswer> {
  try {
    let name = "a file";
    const spec: ToolSpec = { name: "chrome_upload", caption: () => `Uploaded ${clip(name, 40)} to ${clip(input.site, 60)}`, timeoutMs: 60_000 };
    // the browser first: a computer the caller may not see answers the same whatever file is named. Only the caller's own browser takes a file: the person's Chrome and an older desktop do not
    const r = await prepare(ctx, input.computerId, spec);
    if (!r?.browser)
      raise(
        ctx,
        "validation.bad_input",
        input.computerId !== undefined
          ? "An older desktop computer cannot take a file. Leave out computerId to use your own browser."
          : `${r?.personal ? "A file cannot be put into a page in the person's own Chrome" : "Your browser is still on your older desktop computer, which cannot take a file"}. Ask the person to attach it on the page.`,
      );
    const file = await fileBytes(ctx, input.fileId);
    name = file.name;
    const out = await call(ctx, r, spec, defined({ tabId: input.tabId, ref: input.ref, site: input.site, ...file }));
    return shape(ctx, "chrome_upload", out, { ok: "b", name: "s", size: "n", field: "s?" });
  } catch (e) {
    const err = (e as { error?: { code?: string; details?: { agentd?: string } } } | null)?.error;
    // everything but a browser that was reached and did not say is known to have put nothing on the page
    if (err && (err.details?.agentd === undefined || NOTHING_DONE.has(err.details.agentd)) && err.code !== "provider.unavailable")
      return marked(e);
    throw e;
  }
}
