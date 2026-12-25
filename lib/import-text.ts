// Local history is untrusted source material. This boundary runs before preview
// and again before persistence, including direct capability callers.
const REDACTED = "[REDACTED]";
const WRAPPERS =
  "environment_context|environment_details|environment_variables|user_instructions|instructions|system-reminder|system|developer";

// Every rule here walks the text once. A pattern that can start again inside its own match takes
// minutes on a long odd line, and this runs on the server.

// Drops whole instruction and environment blocks. An unfinished block takes the rest of the text
// with it rather than showing half a private instruction.
function dropBlocks(text: string): string {
  const tags = [...text.matchAll(new RegExp(`<(/?)(${WRAPPERS})(?:\\s[^<>]*)?>`, "gi"))];
  const ends = new Map<string, RegExpMatchArray[]>();
  for (const tag of tags) {
    if (!tag[1]) continue;
    const name = tag[2]!.toLowerCase();
    const list = ends.get(name);
    if (list) list.push(tag);
    else ends.set(name, [tag]);
  }
  const passed = new Map<string, number>();
  let kept = "";
  let from = 0;
  for (const tag of tags) {
    if (tag[1] || tag.index! < from) continue;
    const name = tag[2]!.toLowerCase();
    const list = ends.get(name) ?? [];
    let next = passed.get(name) ?? 0;
    while (next < list.length && list[next]!.index! < tag.index!) next++;
    passed.set(name, next);
    const end = list[next];
    if (!end) return kept + text.slice(from, tag.index);
    kept += text.slice(from, tag.index);
    from = end.index! + end[0].length;
  }
  return kept + text.slice(from);
}

// A signed token is three parts with dots between them, the first beginning "eyJ".
function cutSignedTokens(run: string): string {
  const parts = run.split(".");
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const start = parts[i]!.search(/\beyJ./);
    if (start < 0 || !parts[i + 1] || !parts[i + 2]) out.push(parts[i]!);
    else {
      out.push(parts[i]!.slice(0, start) + REDACTED);
      i += 2;
    }
  }
  return out.join(".");
}

export function sanitizeImportedText(text: string): string {
  let out = text;
  out = dropBlocks(out);
  out = out.replace(
    /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|$)/g,
    REDACTED,
  );
  // Dotenv and shell exports: preserve the variable name, never its value.
  out = out.replace(/(^|\n)([ \t]*(?:export[ \t]+)?[A-Z_][A-Z0-9_]*[ \t]*=)[^\r\n]*/g, `$1$2${REDACTED}`);
  // Common credential assignments in JSON, YAML and pasted prose.
  out = out.replace(
    /((?:["']?)(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|authorization|secret|token)(?:["']?)\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;}\n]+)/gi,
    `$1${REDACTED}`,
  );
  out = out.replace(
    /\b(?:sk-(?:proj-|ant-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[A-Za-z0-9_-]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16})\b/g,
    REDACTED,
  );
  out = out.replace(/\bBearer\s+[A-Za-z0-9._~+\/-]{8,}=*/gi, `Bearer ${REDACTED}`);
  out = out.replace(/[A-Za-z0-9_.-]+/g, (run) => (run.includes("eyJ") ? cutSignedTokens(run) : run));
  out = out.replace(/https?:\/\/[^\s<>"']+/gi, (raw) => {
    try {
      const url = new URL(raw);
      const changed = !!(url.username || url.password);
      url.username = "";
      url.password = "";
      // One pass over the query and one rebuild: setting a part at a time rebuilds it for each.
      const query = new URLSearchParams();
      const hidden = new Set<string>();
      for (const [key, value] of url.searchParams) {
        if (!/(?:token|secret|password|api[_-]?key|signature|credential)/i.test(key)) query.append(key, value);
        else if (!hidden.has(key)) {
          hidden.add(key);
          query.append(key, REDACTED);
        }
      }
      const queryChanged = hidden.size > 0;
      if (queryChanged) url.search = query.toString();
      return changed || queryChanged ? url.toString() : raw;
    } catch {
      return REDACTED;
    }
  });
  return out.trim();
}
