// What a failed real-app walk leaves behind, so the next failure says what happened instead of showing one picture (rc.46: activity.pane's fourth browser context showed the sign-in once in CI, and the job
// log had no daemon output at all). While the walk runs each page's console, every response with a status of 400 or more (url and status) and every failed request are recorded; when the walk fails
// they are written, with the last 50 rows of the daemon's own log (logs.db in the Space's data directory), into the evidence directory. Nothing is asserted here and nothing is written for a walk that passes.
import fs from "node:fs";
import path from "node:path";

interface PageLike {
  on(event: "console", f: (m: { type(): string; text(): string }) => void): unknown;
  on(event: "response", f: (r: { status(): number; url(): string; request(): { method(): string } }) => void): unknown;
  on(event: "requestfailed", f: (r: { url(): string; failure(): { errorText: string } | null }) => void): unknown;
  on(event: "pageerror", f: (e: Error) => void): unknown;
}

export interface Evidence {
  /** Start recording a page; `label` names it in the evidence (a skin and a size). */
  watch(page: PageLike, label: string): void;
  /** Write what was recorded, and the daemon's last log rows, into `outDir`. Call from the walk's catch. */
  /** `readLog` returns the last rows of the daemon log (a test opens the database; this file may not, boundaries B2) and throws when it cannot. */
  dump(outDir: string, spaceDir: string, readLog: (spaceDir: string) => string[]): void;
}

const CAP = 400;

export function failureEvidence(): Evidence {
  const lines: string[] = [];
  const add = (label: string, what: string): void => {
    if (lines.length < 4000) lines.push(`${new Date().toISOString()} [${label}] ${what}`);
  };
  return {
    watch(page, label) {
      page.on("console", (m) => add(label, `console.${m.type()}: ${m.text().slice(0, CAP)}`));
      page.on("pageerror", (e) => add(label, `pageerror: ${e.message.slice(0, CAP)}`));
      page.on("response", (r) => {
        if (r.status() >= 400) add(label, `response ${r.status()} ${r.request().method()} ${r.url().slice(0, CAP)}`);
      });
      page.on("requestfailed", (r) =>
        add(label, `requestfailed ${r.failure()?.errorText ?? ""} ${r.url().slice(0, CAP)}`),
      );
    },
    dump(outDir, spaceDir, readLog) {
      try {
        fs.mkdirSync(outDir, { recursive: true });
        fs.writeFileSync(path.join(outDir, "failure-pages.txt"), `${lines.join("\n")}\n`);
        const log: string[] = [];
        try {
          const db = new DatabaseSync(path.join(spaceDir, "logs.db"), { readOnly: true });
          db.exec("PRAGMA busy_timeout = 3000");
          const rows = db
            .prepare(
              "SELECT at, level, actor, cap, result, substr(msg, 1, 160) AS msg, substr(attrs, 1, 300) AS attrs FROM logs ORDER BY at DESC LIMIT 50",
            )
            .all() as Array<Record<string, unknown>>;
          db.close();
          for (const r of rows.reverse()) log.push(JSON.stringify(r));
        } catch (e) {
          log.push(`the daemon log could not be read: ${(e as Error).message}`);
        }
        fs.writeFileSync(path.join(outDir, "failure-daemon-log.txt"), `${log.join("\n")}\n`);
        console.error(`failure evidence written to ${outDir} (failure-pages.txt, failure-daemon-log.txt)`);
      } catch {
        /* evidence is best effort: it never hides the failure it is about */
      }
    },
  };
}
