// The made-up computer the moving-in tests bring from: its chats, its folders and the line to the server.
import type { ChatFinder } from "./bring.ts";
import { lastLook } from "./last-look.ts";

export const src = (provider: string, i: number) => ({ provider, sessionId: `s${i}`, sessionKey: `${provider}:${i}`, updatedAt: String(1_700_000_000_000 + i * 60_000) });
export const all = [...Array.from({ length: 6 }, (_, i) => src("claude", i)), src("codex", 9)];

export function computer(sources = all) {
  const kept = new Map<string, string>();
  const sent: string[] = [];
  const line = { open: true, looks: 0, blind: false, refuses: "", closeAfter: Infinity };
  const finder = {
    now: () => 1_800_000_000_000,
    pause: (ms: number) => (ms ? new Promise<void>(() => {}) : Promise.resolve()), // the app is closed before the line is back
    keep: () => ({ getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) }),
    discover: async () => { line.looks++; if (line.blind) throw new Error("no folder"); return sources; },
    preview: async (s: { sessionId: string }) => ({ sourceSessionId: s.sessionId, startedAt: 1, messages: [{ sourceMessageId: "m", role: "user", text: "hello", at: 1 }] }),
  } as unknown as ChatFinder;
  const call = async (_cap: string, input: unknown) => {
    const key = (input as { sourceKey: string }).sourceKey;
    if (!line.open || key === line.refuses) throw new Error("no line");
    sent.push(key);
    if (sent.length >= line.closeAfter) line.open = false;
    return {};
  };
  return { finder, call, sent, line, chosen: sources.filter((s) => s.provider === "claude") as never };
}

export function withFolders(c: ReturnType<typeof computer>, answer: () => unknown = () => ({})) {
  const item = (kind: string, name: string) => ({ key: name, kind, name, bytes: 5 });
  const found = [
    { key: "a", kind: "project", chats: ["claude:5", "claude:3", "claude:1"], items: [item("memory", "tone.md"), item("skill", "ship"), item("instructions", "CLAUDE.md")] },
    { key: "b", kind: "project", chats: ["claude:4"], items: [item("skill", "draw")] },
    { key: "you", kind: "you", chats: ["claude:2"], items: [item("instructions", "CLAUDE.md")] },
  ];
  const folders: { repo: unknown; consent: { previewedAt: number; confirmedAt: number }; items: { kind: string; name: string; text: string }[] }[] = [];
  const texts: Record<string, string> = {};
  const finder = {
    ...c.finder,
    folders: { find: async () => found, read: async (i: { name: string }) => [{ path: i.name, text: texts[i.name] ?? `words of ${i.name}`, cut: false }] },
    preview: async (s: { sessionId: string }) => ({ ...(await c.finder.preview(s as never)), repo: { root: "/w/site" } }),
  } as unknown as ChatFinder;
  const call = async (cap: string, input: unknown) => {
    if (cap !== "sessions.import_folder") return c.call(cap, input);
    folders.push(input as (typeof folders)[number]);
    return answer();
  };
  return { finder, call, folders, texts, look: () => lastLook(finder, found as never) };
}
