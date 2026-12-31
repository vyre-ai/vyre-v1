// Local history is untrusted source material. This boundary runs before preview
// and again before persistence, including direct capability callers.
import { cutLabelled, REDACTED, TALK } from "./import-labels.ts";

const WRAPPERS =
  "environment_context|environment_details|environment_variables|user_instructions|instructions|system-reminder|system|developer";

// What the labels above have cut already, the end of a bold label, and an ordinary word in marks.
const LEAVE = `(?!\\*\\*\\s|[*_\`"']{0,4}\\[REDACTED\\][^\\w\\s]{0,8}(?:[\\s,;}]|$)|[*_\`]{1,3}(?:${TALK})[*_\`.])`;
const MARKED = "`[^`\\n]+`|\\*\\*[^*\\n]+\\*\\*";

const SAID = new RegExp(
  `(\\b(?:password|passwd|passcode|mot de passe|pin(?: code)?)\\b(?:[ \\t]+(?:for|to|of)[ \\t]+[^.:=\\n]{1,40}?)?(?:[ \\t]+(?:is|est)[ \\t]+(?:now[ \\t]+)?|[ \\t]*[:=][ \\t]*))(?!(?:${TALK})(?![\\w-])|\\[)${LEAVE}(${MARKED}|"[^"\\n]*"|'[^'\\n]*'|[^\\s,;}"']+)`,
  "gi",
);

// Common credential assignments in JSON, YAML and pasted prose.
const ASSIGNED = new RegExp(
  `((?:["']?)(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret[_-]?access[_-]?key|password|passwd|authorization|secret|token)(?:["']?)\\s*[:=]\\s*)(?!-\\s)${LEAVE}(?:${MARKED}|"[^"\\n]*"|'[^'\\n]*'|(?:Bearer|Basic|Token|ApiKey)[ \\t]+[^\\s,;}\\n]+|[^\\s,;}\\n]+)`,
  "gi",
);

// Every rule here walks the text once. A pattern that can start again inside its own match takes
// minutes on a long odd line, and this runs on the server.

// Drops whole instruction and environment blocks. An unfinished block takes the rest of the text
// with it rather than showing half a private instruction.
function dropBlocks(text: string): string {
  // a tag runs to the first ">" after its name, whatever is between; each stretch is looked at once
  const tags: { index: number; end: number; closing: boolean; name: string }[] = [];
  let taken = 0;
  for (const m of text.matchAll(new RegExp(`<(/?)(${WRAPPERS})(?=[\\s>])`, "gi"))) {
    if (m.index < taken) continue;
    const close = text.indexOf(">", m.index);
    if (close < 0) break;
    taken = close + 1;
    tags.push({ index: m.index, end: taken, closing: m[1] === "/", name: m[2]!.toLowerCase() });
  }
  const ends = new Map<string, typeof tags>();
  for (const tag of tags) {
    if (!tag.closing) continue;
    const list = ends.get(tag.name);
    if (list) list.push(tag);
    else ends.set(tag.name, [tag]);
  }
  const passed = new Map<string, number>();
  let kept = "";
  let from = 0;
  for (const tag of tags) {
    if (tag.closing || tag.index < from) continue;
    const list = ends.get(tag.name) ?? [];
    let next = passed.get(tag.name) ?? 0;
    while (next < list.length && list[next]!.index < tag.index) next++;
    passed.set(tag.name, next);
    const end = list[next];
    if (!end) return kept + text.slice(from, tag.index);
    kept += text.slice(from, tag.index);
    from = end.end;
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
  return cutSecrets(dropBlocks(text));
}

/** Cuts passwords and keys, and nothing else: in a file the person wrote as instructions, an <instructions> block is their own words. */
export function cutSecrets(text: string): string {
  let out = text;
  out = out.replace(
    /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END (?:[A-Z0-9 ]+ )?PRIVATE KEY(?: BLOCK)?-----|$)/g,
    REDACTED,
  );
  out = cutLabelled(out);
  // Dotenv and shell exports: preserve the variable name, never its value.
  out = out.replace(/(^|\n)([ \t]*(?:export[ \t]+)?[A-Z_][A-Z0-9_]*[ \t]*=)[^\r\n]*/g, `$1$2${REDACTED}`);
  // A sign-in inside an address of any kind (a database, a cache, a mail server).
  out = out.replace(/\b([a-z][a-z0-9+.-]{0,30}:\/\/)[^\s/?#"'<>:]*:[^\s/?#"'<>]*@/gi, `$1${REDACTED}@`);
  // a database password may hold a "/" or "#" the address form above does not allow
  out = out.replace(
    /\b((?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?):\/\/)[^\s"'<>:@]{0,100}:[^\s"'<>@]{1,200}@/gi,
    `$1${REDACTED}@`,
  );
  // passwords given to a command
  out = out.replace(/(\bcurl\b[^\n]{0,200}?[ \t](?:-u|--user)[ \t=]*["']?[^\s:"']{1,100}:)[^\s"']+/g, `$1${REDACTED}`);
  out = out.replace(/(\b(?:mysql|mysqldump|mariadb)\b[^\n]{0,200}?[ \t]-p)(?=[^\s-])("[^"\n]*"|'[^'\n]*'|[^\s;|&]+)/g, `$1${REDACTED}`);
  out = out.replace(/(\bsshpass[ \t]+-p[ \t]*)("[^"\n]*"|'[^'\n]*'|[^\s;|&]+)/g, `$1${REDACTED}`);
  // "I changed the password to ..."
  out = out.replace(
    /(\b(?:change[sd]?|set|reset|update[sd]?)\b[^.:=\n]{0,40}?\b(?:password|passcode|pin)[ \t]+to[ \t]+)(?!(?:a|an|the|something|what|be|my|your|his|her|their)\b|\[)("[^"\n]*"|'[^'\n]*'|[^\s,;}"']+)/gi,
    `$1${REDACTED}`,
  );
  // the same said in German, Spanish and Thai
  out = out.replace(
    /(\b(?:passwort|kennwort|contraseña)(?:[ \t]+(?:ist|lautet|es)[ \t]+|[ \t]*[:=][ \t]*))(?!(?:falsch|nicht|incorrecta|obligatoria)\b|\[)("[^"\n]*"|'[^'\n]*'|[^\s,;}"']+)/gi,
    `$1${REDACTED}`,
  );
  out = out.replace(/(รหัสผ่าน[ \t]*(?:ของ[^\n]{0,30}?)?(?:คือ|เป็น|[:=])[ \t]*)(?!ไม่|\[)([^\s,;"']+)/g, `$1${REDACTED}`);
  // A password or PIN said in a sentence. A word that only talks about it ("is wrong") stays.
  out = out.replace(SAID, `$1${REDACTED}`);
  // the same inside JSON that is itself inside a string
  out = out.replace(
    /(\\"(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|secret|token)\\"\s*:\s*\\")[^"\\\n]+/gi,
    `$1${REDACTED}`,
  );
  out = out.replace(ASSIGNED, `$1${REDACTED}`);
  out = out.replace(
    /\b(?:sk-(?:proj-|ant-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[A-Za-z0-9_-]{20,}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|whsec_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{30,}|re_(?=[A-Za-z0-9_]{0,60}\d)[A-Za-z0-9]{8,40}_[A-Za-z0-9]{16,}|hf_[A-Za-z0-9]{30,}|SG\.[A-Za-z0-9_-]{16,64}\.[A-Za-z0-9_-]{16,64}|\d{8,10}:AA[A-Za-z0-9_-]{32,}|(?:AKIA|ASIA)[A-Z0-9]{16})\b/g,
    REDACTED,
  );
  out = out.replace(/\b(hooks\.slack\.com\/(?:services|workflows|triggers)\/)[A-Za-z0-9_\/-]+/gi, `$1${REDACTED}`);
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
