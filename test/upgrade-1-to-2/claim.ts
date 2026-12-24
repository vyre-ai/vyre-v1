// Makes the fixture Space owner account, once.
//   node scripts/claim.ts <data dir> <base url> [--user jordan] [--name "Jordan Lee"]
// It opens the one-time claim link the server wrote into <data dir>/logs/claim-link.txt, the way the app's claim page does (a real key bundle, the same capability), then writes the sign-in
// into <data dir>/../OWNER.txt with mode 600. It prints no secret. A second run finds no claim link and does nothing.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { makeBundle } from "../../client/src/crypto/keys.ts";

const [dataDir, base] = process.argv.slice(2);
if (!dataDir || !base) {
  console.error("usage: node scripts/claim.ts <data dir> <base url> [--user u] [--name n]");
  process.exit(2);
}
const opt = (name: string, d: string): string => {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 ? process.argv[at + 1]! : d;
};
const username = opt("user", "jordan");
const displayName = opt("name", "Jordan Lee");
const linkFile = path.join(dataDir, "logs", "claim-link.txt");
const ownerFile = path.join(path.dirname(dataDir), "OWNER.txt");
// a fresh server writes the link a moment after it listens
for (let i = 0; i < 60 && !fs.existsSync(linkFile) && !fs.existsSync(ownerFile); i++) await new Promise((r) => setTimeout(r, 500));
if (!fs.existsSync(linkFile)) {
  console.log(fs.existsSync(ownerFile) ? "already claimed" : "no claim link and no OWNER.txt: nothing to do");
  process.exit(0);
}
const link = new URL(fs.readFileSync(linkFile, "utf8").trim());
const code = decodeURIComponent(link.pathname.split("/").pop() ?? "");
const spaceId = new URLSearchParams(link.hash.slice(1)).get("s") ?? "";
const word = (n: number): string => crypto.randomBytes(n).toString("base64url");
const password = `${word(9)}-${word(9)}`;
const recovery = Array.from({ length: 4 }, () =>
  Array.from(crypto.randomBytes(4), (b) => "ABCDEFGHJKMNPQRSTVWXYZ23456789"[b % 30]).join(""),
).join("-");
const made = await makeBundle(password, recovery, { spaceId });
const keys = {
  personKeyByPassword: made.personKeyByPassword,
  ...(made.personKeyByRecovery ? { personKeyByRecovery: made.personKeyByRecovery } : {}),
  publicKey: made.publicKey,
  privateKeyWrapped: made.privateKeyWrapped,
  spaceKeys: made.spaceKeys,
};
const r = await fetch(`${base}/v1/identity/claim_owner`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    idempotencyKey: `preview-claim-${word(6)}`,
    code,
    spaceId,
    username,
    displayName,
    password,
    deviceName: "Preview browser",
    deviceClass: "web",
    keys,
  }),
});
const body = (await r.json()) as { error?: { code?: string; message?: string } };
if (r.status !== 200) {
  console.error(`claim failed: HTTP ${r.status} ${body.error?.code ?? ""}`);
  process.exit(1);
}
fs.writeFileSync(
  ownerFile,
  `Vyre preview Space: owner sign-in\nSpace: ${spaceId}\nUsername: ${username}\nPassword: ${password}\nRecovery code: ${recovery}\n`,
  { mode: 0o600 },
);
fs.chmodSync(ownerFile, 0o600);
console.log(`claimed ${spaceId} as ${username}; sign-in written to ${ownerFile} (mode 600)`);
