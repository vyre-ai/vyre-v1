// Plugins on a turn that carries the server's Claude sign-in (ticket 732). Claude Code starts some plugin programs outside the second wall, so these turns get a copy with only what is safe: commands, agents
// and skills as text with a few known header lines. Hooks, language servers, monitors, settings and everything else stay out. Add-on servers come through Vyre's own list, not from here.
import fs from "node:fs";
import path from "node:path";
import { parseFrontMatter } from "../../lib/skill-md.ts";

const FRONT = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
/** `allowed-tools` is not here: it would let commands through. */
const HEADERS = ["name", "description", "argument-hint", "model", "tools", "disable-model-invocation", "user-invocable", "context", "agent"];

/** The header written again from the lines that are known, so nothing hides in another spelling of YAML; and no text that runs a command while it is read. */
export function safeText(text: string): string {
  const front = FRONT.exec(text);
  const meta = front ? parseFrontMatter(front[1]!) : {};
  const lines = HEADERS.flatMap((k) => {
    const v = meta[k];
    if (typeof v === "boolean") return [`${k}: ${v}`];
    if (typeof v === "string") return [`${k}: ${JSON.stringify(v)}`];
    if (Array.isArray(v)) return [`${k}: ${JSON.stringify(v.join(", "))}`];
    return [];
  });
  const body = (front ? text.slice(front[0].length) : text).replace(/!(?=`)/g, "");
  // a file that began with --- and was not read as a header must not be read as one by Claude Code
  const start = lines.length > 0 ? `---\n${lines.join("\n")}\n---\n` : /^\s*---/.test(body) ? "\n\n" : "";
  return start + body;
}

function copy(from: string, to: string, markdownOnly: boolean): void {
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name);
    const b = path.join(to, e.name);
    // a name with a dot in front is a folder of settings (.claude, .claude-plugin); a link is neither file nor folder here
    if (e.name.startsWith(".")) continue;
    if (e.isDirectory()) copy(a, b, markdownOnly);
    else if (e.isFile()) {
      const md = /\.md$/i.test(e.name);
      if (markdownOnly && !md) continue;
      fs.mkdirSync(to, { recursive: true });
      if (md) fs.writeFileSync(b, safeText(fs.readFileSync(a, "utf8")));
      else fs.copyFileSync(a, b);
    }
  }
}

/** A safe copy of a plugin folder, beside it (the chat reads that place and cannot change it). The caller removes it when the program has ended. */
export function safePluginDir(dir: string): string {
  const out = fs.mkdtempSync(`${dir}.signin-`);
  try {
    fs.chmodSync(out, 0o755);
    for (const [part, markdownOnly] of [["commands", true], ["agents", true], ["skills", false]] as const) {
      const from = path.join(dir, part);
      if (fs.existsSync(from) && fs.lstatSync(from).isDirectory()) copy(from, path.join(out, part), markdownOnly);
    }
    const manifest = path.join(dir, ".claude-plugin/plugin.json");
    if (fs.existsSync(manifest)) {
      const m = JSON.parse(fs.readFileSync(manifest, "utf8")) as Record<string, unknown>;
      const keep = Object.fromEntries(["name", "version", "description"].filter((k) => typeof m[k] === "string").map((k) => [k, m[k]]));
      fs.mkdirSync(path.join(out, ".claude-plugin"), { recursive: true });
      fs.writeFileSync(path.join(out, ".claude-plugin/plugin.json"), JSON.stringify(keep));
    }
    return out;
  } catch (e) {
    fs.rmSync(out, { recursive: true, force: true });
    throw e;
  }
}
