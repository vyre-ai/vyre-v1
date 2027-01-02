// The database of one website: add it, back it up, download a backup, put one back. Every value from data goes through esc().
import { ago } from "../ago.ts";
import { esc } from "../esc.ts";
import type { SurfaceCtx } from "../surface.ts";
import { why } from "../why.ts";
import type { Note } from "./model.ts";
import type { Backup, Backups, Site } from "./queries.ts";
import { button, field, notesHtml } from "./views.ts";

export const sizeText = (bytes: number): string =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : bytes < 1024 ** 3 ? `${Math.round(bytes / 1024 ** 2)} MB` : `${(bytes / 1024 ** 3).toFixed(1)} GB`;

export type Database = {
  /** undefined: still being read. A string: why it could not be read. */
  backups: Backups | string | undefined;
  typed: Record<string, string>;
  /** the press that must be made a second time */
  sure: string;
  busy: boolean;
  /** what a press on this part was answered with */
  said: readonly Note[];
  now: number;
};

const making = (b: Backup): boolean => b.state === "queued" || b.state === "running";

const about = (b: Backup): string => {
  if (b.state === "failed") return b.note ?? "It failed.";
  if (b.state !== "ready") return "Backing up";
  return [b.bytes === undefined ? "" : sizeText(b.bytes), b.pinned ? "Kept" : "", b.keepUntil ? "Made before a restore" : ""].filter(Boolean).join(", ");
};

function rowHtml(v: Database, b: Backup, name: string): string {
  const id = b.backupId;
  const when = ago(b.at, v.now);
  const ready =
    b.state === "ready"
      ? button("dbdownload", "Download", { id, quiet: true, off: v.busy }) +
        button("dbask", "Put back", { id, quiet: true, off: v.busy }) +
        button("dbpin", b.pinned ? "Stop keeping" : "Keep", { id, quiet: true, off: v.busy })
      : "";
  const remove = button("dbdelete", v.sure === `dbdelete:${id}` ? "Yes, delete it" : "Delete", { id, quiet: true, off: v.busy });
  const press = making(b) ? "" : `<span class="ws-small">${ready}${remove}</span>`;
  const ask =
    v.typed["dbRestore"] === id
      ? `<div class="ws-ask"><p class="ws-note">Put back the backup from ${esc(when)}? What is in the database now is backed up first and kept for 7 days. The website loses its connection for a moment.</p>${field(`Type ${name} to confirm`, "dbName", v.typed["dbName"] ?? "")}<div class="ws-acts">${button("dbrestore", "Put it back", { id, off: v.busy })}${button("dbno", "Cancel", { quiet: true })}</div></div>`
      : "";
  return `<li class="ws-item"><span class="ws-t"><b>${esc(when)}</b><span>${esc(about(b))}</span></span>${press}${ask}</li>`;
}

export function databaseHtml(v: Database, site: Site): string {
  const pg = site.addons?.find((a) => a.kind === "postgres");
  const head = `<h2>Database</h2>${notesHtml(v.said)}`;
  if (!pg)
    return `${head}<p class="ws-q">This website has no database of its own. One gives it DATABASE_URL, from the next time you publish.</p><div class="ws-acts">${button("dbadd", "Add a database", { quiet: true, off: v.busy })}</div>`;
  const b = v.backups;
  if (typeof b === "string") return `${head}<p class="ws-q">${esc(b)}</p>`;
  if (!b) return head;
  if (!b.hasDatabase) {
    const why = pg.state === "failed" ? `The database did not start. ${pg.detail ?? ""}`.trim() : "The database is starting.";
    return `${head}<p class="ws-q">${esc(why)}</p>`;
  }
  const busy = b.backups.some(making);
  const size = b.database?.bytes === undefined ? "" : `The database is ${sizeText(b.database.bytes)}. `;
  const old = b.database?.replacedBytes === undefined ? "" : ` The database from before the last restore (${sizeText(b.database.replacedBytes)}) is kept until its backup goes.`;
  const list = b.backups.length ? `<ul class="ws-list">${b.backups.map((x) => rowHtml(v, x, site.name)).join("")}</ul>` : "";
  return `${head}<p class="ws-q">${esc(`${size}${b.backups.length ? "Backups are kept on this server." : "No backups yet."}${old}`)}</p><div class="ws-acts">${button("dbbackup", busy ? "Backing up" : "Back up now", { off: v.busy || busy })}</div>${list}`;
}

export type DatabaseRoom = {
  el: HTMLElement;
  page: { site: Site | null; backups: Backups | string | undefined; typed: Record<string, string>; sure: string; busy: boolean; said: readonly Note[] };
  ctx(): SurfaceCtx;
  draw(): void;
  write(work: (here: () => boolean) => Promise<void>): void;
  /** The write goes out; null when it waits for a yes or the person has left. */
  send(here: () => boolean, name: string, input: unknown, what: string): Promise<{ out: unknown } | null>;
  twice(mark: string, sure: string, go: () => void): void;
  reread(): Promise<void>;
  readBackups(): Promise<void>;
  key(): string;
};

export function databaseActs(room: DatabaseRoom): Record<string, (id: string, sure: string) => void> {
  const { page } = room;
  /** A write about this website; its answer is said under Database, where it was pressed. */
  const on = (name: string, more: object, what: string, after: (out: unknown) => Note[]): void => {
    const siteId = page.site?.siteId;
    if (!siteId || page.busy) return;
    page.said = [];
    room.write(async (here) => {
      try {
        const got = await room.send(here, name, { siteId, ...more }, what);
        if (!got) return;
        page.said = after(got.out);
      } catch (e) {
        if (here()) page.said = [{ text: why(e, "That did not work. Try again."), bad: true }];
        return;
      }
      await room.reread();
      await room.readBackups();
    });
  };

  const download = (backupId: string): void => {
    const siteId = page.site?.siteId;
    if (!siteId || page.busy) return;
    page.said = [];
    room.write(async (here) => {
      try {
        const got = (await room.ctx().data.get("sites.backup_download", { siteId, backupId })) as { files: { name: string; url: string }[]; note?: string } | null;
        const blobUrl = room.ctx().blobUrl;
        if (!got || !blobUrl) throw new Error("no download here");
        // the host fetches with the person's sign-in; the address it gives back is saved under the file's name, never opened as a page
        for (const f of got.files) {
          const a = room.el.ownerDocument.createElement("a");
          a.href = await blobUrl(f.url);
          a.download = f.name;
          room.el.appendChild(a);
          a.click();
          a.remove();
        }
        if (here()) page.said = [{ text: got.note ?? "Downloaded." }];
      } catch (e) {
        if (here()) page.said = [{ text: why(e, "The backup could not be downloaded."), bad: true }];
      }
    });
  };

  return {
    dbadd: () => on("sites.addon_add", { kind: "postgres", idempotencyKey: room.key() }, "Adding the database", () => [{ text: "The database is added. Publish again so the website gets it." }]),
    dbbackup: () => on("sites.backup_create", {}, "Backing up", () => []),
    dbpin: (backupId) => {
      const b = typeof page.backups === "object" ? page.backups.backups.find((x) => x.backupId === backupId) : undefined;
      if (b) on("sites.backup_pin", { backupId, pinned: !b.pinned }, "Keeping the backup", () => []);
    },
    dbdownload: download,
    dbdelete: (backupId, sure) => room.twice(`dbdelete:${backupId}`, sure, () => on("sites.backup_delete", { backupId }, "Deleting the backup", () => [{ text: "The backup is deleted." }])),
    dbask: (backupId) => {
      page.typed["dbRestore"] = backupId;
      delete page.typed["dbName"];
      page.said = [];
      room.draw();
    },
    dbno: () => {
      delete page.typed["dbRestore"];
      room.draw();
    },
    dbrestore: (backupId) => {
      const name = page.site?.name ?? "";
      if ((page.typed["dbName"] ?? "").trim().toLowerCase() !== name.trim().toLowerCase()) {
        page.said = [{ text: `Type ${name} to confirm.`, bad: true }];
        return room.draw();
      }
      if (page.busy) return;
      delete page.typed["dbRestore"];
      on("sites.backup_restore", { backupId }, "Putting the backup back", (out) => {
        const r = out as { ok?: boolean; detail?: string } | null;
        return [r?.ok === false ? { text: r.detail ?? "It stopped part way.", bad: true } : { text: r?.detail ?? "The backup is put back." }];
      });
    },
  };
}
