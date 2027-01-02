// The live map of Files\x27 tree: each read of place.ts is one capability of the product.
import { maps as share } from "../share/live.ts";
import type { LiveMaps } from "../provider/types.ts";
import { folderChats, startInput, whoAnswers } from "./who.ts";
import { limitCall, openOfFolder, toldWhoOpens } from "../files-open.ts";
import { goOnMap } from "../go-on.ts";
import { assistantOf } from "../shell/assistant.ts";

export const maps: LiveMaps = {
  get: {
    ...share.get,
    "files.place.roots": { cap: "files.tree", input: () => ({}) },
    // who can open a project's own folder (who-opens.ts)
    "files.place.open": {
      cap: "spaces.switcher",
      input: () => ({}),
      out: async (me, i, _also, _call, client) => (client && toldWhoOpens(me as { kind?: unknown; role?: unknown } | null) ? ((await openOfFolder((c, x) => client.call(c, x), (i as { folderId: string }).folderId)) ?? null) : null),
    },
    "files.place.pages": { cap: "sites.list", input: () => ({ kind: "artifact", limit: 500 }) },
    "files.place.changed": { cap: "files.list", input: () => ({ changed: true, sort: "updated", dir: "desc", limit: 6 }) },
    "files.place.findFolders": { cap: "files.folder.search", input: (i) => ({ q: (i as { q: string }).q, limit: 12 }) },
    "files.place.folderName": { cap: "files.folder.get", input: (i) => ({ folderId: (i as { folderId: string }).folderId }) },
    "files.place.findFiles": { cap: "search.query", input: (i) => ({ q: (i as { q: string }).q, types: ["file"], mode: "keyword", limit: 50 }) },
    "files.place.file": { cap: "files.get", input: (i) => ({ fileId: (i as { fileId: string }).fileId }) },
    "files.place.thumbs": { cap: "previews.thumbnails", input: (i) => ({ fileIds: (i as { fileIds: string[] }).fileIds, size: "m" }) },
    "files.place.text": { cap: "previews.text", input: (i) => ({ fileId: (i as { fileId: string }).fileId }) },
    // the notes files Vyre wrote its guide into (guide-repair.ts)
    "files.place.versions": { cap: "files.versions", input: (i) => ({ fileId: (i as { fileId: string }).fileId }) },
    "files.place.versionText": { cap: "files.read", input: (i) => ({ ...(i as { fileId: string; versionId?: string }), as: "text" }) },
    "files.place.agents": { cap: "agents.list", input: () => ({}) },
    // the chats of an open folder (folder-chats.ts)
    "files.place.chats": folderChats,
    "files.place.who": whoAnswers,
    // the terminal chats of a folder on the person's computer (folder-terminal.ts)
    "files.place.oldChats": { cap: "sessions.list", input: () => ({ limit: 1 }) },
    "files.place.assistant": { cap: "agents.list", input: () => ({ section: "personal", limit: 100 }), out: assistantOf },
    "files.place.folder": {
      cap: "files.list",
      input: (i) => {
        const { folderId, cursor } = i as { folderId: string; cursor?: string };
        return { folder: folderId, ...(cursor ? { cursor } : {}) };
      },
    },
    "files.place.lists": { cap: "schema.types.list", input: () => ({ section: "space", limit: 200 }) },
    "files.place.drives": { cap: "mounts.list", input: () => ({}) },
    "files.place.databases": { cap: "mounts.database_list", input: () => ({}) },
    "files.place.dbTables": { cap: "mounts.database_tables", input: (i) => ({ databaseId: (i as { databaseId: string }).databaseId }) },
    "files.place.dbRows": {
      cap: "mounts.database_rows",
      input: (i) => {
        const { databaseId, table, offset } = i as { databaseId: string; table: string; offset: number };
        return { databaseId, table, offset };
      },
    },
  },
  act: {
    ...share.act,
    "files.place.startChat": {
      cap: "threads.start",
      input: (i) => {
        const { folderId, to, text, key } = i as { folderId: string; to: string; text: string; key: string };
        return startInput(folderId, to, text, key);
      },
    },
    // a folder becomes a project; the Assistant reads it in a chat of the project that only its maker sees
    "files.place.makeProject": { cap: "projects.create", input: (i) => ({ type: "project", title: (i as { name: string }).name, idempotencyKey: (i as { key: string }).key }) },
    "files.place.projectChat": {
      cap: "threads.start",
      input: (i) => {
        const { folderId, projectId, key } = i as { folderId: string; projectId: string; key: string };
        return { kind: "chat", agentIds: [], projectId, folderId, reach: "people", idempotencyKey: key };
      },
    },
    "files.place.projectAsk": { cap: "chat.post", input: (i) => ({ threadId: (i as { threadId: string }).threadId, body: (i as { text: string }).text, idempotencyKey: (i as { key: string }).key }) },
    "files.place.limit": { cap: "access.audience_set", input: (i) => limitCall((i as { recordId: string }).recordId), out: () => ({ ok: true }) },
    "files.place.uploadUrl": { cap: "files.upload_url" },
    "files.place.bringChat": { cap: "sessions.import" },
    "files.place.goOn": goOnMap,
    "files.place.create": { cap: "files.create" },
    "files.place.remove": { cap: "files.delete" },
    "files.place.restoreVersion": { cap: "files.restore_version" },
    "files.place.restore": { cap: "files.restore" },
    "files.place.rename": { cap: "files.rename" },
    "files.place.move": { cap: "files.move" },
    "files.place.newFolder": { cap: "files.folder.create" },
    "files.place.renameFolder": { cap: "files.folder.rename" },
    "files.place.moveFolder": { cap: "files.folder.move" },
    "files.place.removeFolder": { cap: "files.folder.delete" },
    "files.place.restoreFolder": { cap: "files.folder.restore" },
  },
};
