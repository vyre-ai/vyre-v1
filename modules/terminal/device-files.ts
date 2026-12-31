// A file between the person's computer and Vyre, over the way commands already take there (impl.ts `machine`): one place, one link, no second protocol.
// The bytes travel as base64 text. The paths go in settings, never into the command, so no name can be read as shell.
import type { ShellRun } from "./impl.ts";

export interface Machine {
  run: ShellRun;
  home: string;
}

/** What could not be done, in words for the person. */
export class FileRefused extends Error {}

/** One setting of a command holds this much; a bigger file goes over in several. */
const PIECE = 64 * 1024;

export function placeOnComputer(m: Machine, named: string): string {
  const p = named.trim();
  if (p === "" || p.includes("\0")) throw new FileRefused("Name the file by its path on the computer.");
  if (p === "~") return m.home;
  if (p.startsWith("~/")) return `${m.home}/${p.slice(2)}`;
  return p.startsWith("/") ? p : `${m.home}/${p}`;
}

async function said(m: Machine, command: string, env: Record<string, string>, signal: AbortSignal): Promise<{ exitCode: number | null; text: string }> {
  const parts: string[] = [];
  const { exitCode } = await m.run({ command, cwd: m.home, env, clean: true, signal, onData: (t) => parts.push(t) });
  return { exitCode, text: parts.join("") };
}

export async function readFromComputer(m: Machine, named: string, max: number, signal: AbortSignal): Promise<Buffer> {
  const env = { VYRE_FILE: placeOnComputer(m, named) };
  const size = await said(m, '[ -f "$VYRE_FILE" ] && wc -c < "$VYRE_FILE"', env, signal);
  if (size.exitCode !== 0) throw new FileRefused(`There is no file at ${env.VYRE_FILE} on that computer.`);
  const tooBig = `That file is over ${Math.floor(max / 1024 / 1024)} MB, which is the most that can be brought over.`;
  if (Number(size.text.trim()) > max) throw new FileRefused(tooBig);
  const got = await said(m, 'base64 < "$VYRE_FILE"', env, signal);
  if (got.exitCode !== 0) throw new FileRefused("The computer could not read that file.");
  const bytes = Buffer.from(got.text, "base64");
  if (bytes.byteLength > max) throw new FileRefused(tooBig);
  return bytes;
}

/** Writes a new file; one that is there already is left as it is. Answers where it went. */
export async function writeToComputer(m: Machine, named: string, bytes: Uint8Array, signal: AbortSignal): Promise<string> {
  const file = placeOnComputer(m, named);
  const env = { VYRE_FILE: file, VYRE_PART: `${file}.vyre-part` };
  // noclobber: the part file is ours alone, and nothing of the person's is written over
  const start = await said(m, 'if [ -e "$VYRE_FILE" ]; then exit 3; fi; set -C; : > "$VYRE_PART"', env, signal);
  if (start.exitCode === 3) throw new FileRefused(`There is already a file at ${file}. Choose another name.`);
  if (start.exitCode !== 0) throw new FileRefused(`The computer could not make a file at ${file}. Does the folder exist?`);
  const text = Buffer.from(bytes).toString("base64");
  try {
    for (let i = 0; i < text.length; i += PIECE) {
      const r = await said(m, 'printf %s "$VYRE_PIECE" >> "$VYRE_PART"', { ...env, VYRE_PIECE: text.slice(i, i + PIECE) }, signal);
      if (r.exitCode !== 0) throw new FileRefused("The computer could not take the whole file.");
    }
    const end = await said(m, 'set -C; base64 -d < "$VYRE_PART" > "$VYRE_FILE"', env, signal);
    if (end.exitCode !== 0) throw new FileRefused("The computer could not write the file.");
  } finally {
    // our own part file, on the way out however it went
    await said(m, 'rm -f "$VYRE_PART"', env, new AbortController().signal).catch((e: unknown) => ({ exitCode: null, text: `the part file stayed: ${String(e)}` }));
  }
  return file;
}
