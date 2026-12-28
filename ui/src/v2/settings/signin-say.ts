// The links and words of an AI sign-in: only an https address without a name or password in it is ever linked, and a failure stays short and plain.
import type { Dyn } from "./dyn.ts";

export const safeHttps = (u: Dyn): string | null => { try { const x = new URL(String(u ?? "")); return x.protocol === "https:" && x.username === "" && x.password === "" ? x.href : null; } catch { return null; } };

export const plainLine = (e: Dyn): string => { const m = e instanceof Error ? e.message : ""; return m !== "" && m.length < 240 ? m : "The sign-in did not finish. Start again."; };
