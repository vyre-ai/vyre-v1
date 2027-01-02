// What a command waiting for a yes does, for the card: whether it deletes, whether it sends something out, or whether nobody can tell. The card says it in Vyre's own words and asks for a press and hold.
// It only reads words for the card; what needs a yes at all is decided on the server (modules/terminal/risk.ts). modules/terminal/command-does.test.ts keeps the two in step on what goes out.
import { commandAsks } from "./command-asks.ts";

export interface CommandDoes {
  deletes?: true;
  sends?: true;
  /** its words cannot be read */
  unread?: true;
}

const SENDS: readonly RegExp[] = [
  /\bcurl\b.*\s(-d|--data\S*|--json|-F|--form\S*|-T|--upload-file|-[a-zA-Z]*[dFT])(\s|=|$)/,
  /\bcurl\b.*\s(-X|--request)[\s=]*[\x27"]?(POST|PUT|PATCH|DELETE)\b/,
  /\bwget\b.*\s--(post-data|post-file|body-data|body-file|method)\b/,
  /\b(sendmail|mutt|mailx)\b|^mail\s/,
  /\bgit\b(\s+-[cC]\s+\S+)*\s+push\b/,
  /\bgh\s+(pr|issue|release|repo|gist)\s+(create|merge|comment|review|close|edit|upload|delete)\b/,
  /\bgh\s+api\b.*\s(-X|--method|-f|-F|--field|--raw-field|--input)\b/,
  /\b(npm|pnpm|yarn|bun|cargo|gem|twine|poetry)\s+(publish|upload|push)\b|\b(docker|helm)\s+push\b/,
];

export function commandDoes(command: string): CommandDoes {
  const inner = command.replace(/\b(?:ba|z|da)?sh\s+-[a-z]*c\s+([\x27"])(.*?)\1/g, "$2");
  // every step of the line: the list of what asks first answers for one of them only
  const parts = [command, ...inner.split(/&&|\|\||[;|\n&]/).map((p) => p.trim()).filter(Boolean)];
  const out: CommandDoes = {};
  for (const p of parts) {
    const kind = commandAsks(p)?.kind;
    if (kind === "delete" || kind === "database" || kind === "containers") out.deletes = true;
    if (kind === "push" || kind === "remote" || SENDS.some((re) => re.test(p))) out.sends = true;
    if (kind === "unread") out.unread = true;
  }
  return out;
}
