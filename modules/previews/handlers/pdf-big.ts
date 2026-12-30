// A big PDF is turned into words with a limit on time and memory, one file at a time, in a program of its own, run the way the other converters are.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Exec } from "./render.ts";

export interface PdfWords {
  text: string;
  pages: number;
}

export const BIG_PDF_LIMITS = { timeoutMs: 60_000, heapMb: 768 };

const SCRIPT = fileURLToPath(new URL("./pdf-text-cli.ts", import.meta.url));

let queue: Promise<unknown> = Promise.resolve();

/** The words and page count, or null when the file needs more time or memory than it may have. `dir` is a scratch folder the caller removes. */
export function bigPdfWords(exec: Exec, dir: string, pdf: Uint8Array, limits = BIG_PDF_LIMITS): Promise<PdfWords | null> {
  const run = queue.then(async (): Promise<PdfWords | null> => {
    const input = path.join(dir, "big.pdf");
    const output = path.join(dir, "words.json");
    fs.writeFileSync(input, pdf);
    const res = await exec([process.execPath, `--max-old-space-size=${limits.heapMb}`, SCRIPT, input, output], {
      cwd: dir,
      timeoutMs: limits.timeoutMs,
    });
    return res.code === 0 && fs.existsSync(output) ? (JSON.parse(fs.readFileSync(output, "utf8")) as PdfWords) : null;
  });
  // the next one waits for this one, however it ended
  queue = run.catch(() => null);
  return run;
}
