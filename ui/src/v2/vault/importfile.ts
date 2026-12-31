// A .env file chosen from the device. It is read here, checked line by line, and handed to the same Add the pasted lines use; nothing is stored until the person presses it.
import { envLines } from "./envlines.ts";
import type { SurfaceCtx } from "../surface.ts";

const MOST = 256 * 1024;
const LINE = /^(?:export\s+)?[A-Za-z][A-Za-z0-9_]*\s*=\s*(.*)$/;

/** The first line that cannot be taken whole (a value over several lines, or one the Add would cut in two), counted from 1; 0 when every line reads */
export function badLine(text: string): number {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!.trim();
    if (!l || l.startsWith("#")) continue;
    const value = l.match(LINE)?.[1], q = value?.[0];
    const open = (q === '"' || q === "'") && (value!.length < 2 || !value!.endsWith(q));
    if (value === undefined || open || envLines(l).length !== 1) return i + 1;
  }
  return 0;
}

/** null when nothing was chosen. Never says a word of what the file holds. */
export async function chooseEnvFile(ctx: SurfaceCtx): Promise<{ text: string } | { msg: string } | null> {
  const chosen = await ctx.pickFile?.({ accept: ".env,text/plain" }).catch(() => null);
  const f = chosen?.[0];
  if (!f) return null;
  if (f.size > MOST) return { msg: "That file is too large for a .env file." };
  const text = (await f.text()).trim();
  const bad = badLine(text);
  if (bad) return { msg: `Line ${bad} of that file cannot be read, so nothing was added.` };
  return envLines(text).length ? { text } : { msg: "That file has no NAME=value lines." };
}
