// The questions the license trial asks a running Space and the running license service (run.sh).
//   node drive.ts <command> <work dir> [args]
import { readFileSync, writeFileSync } from "node:fs";

const [cmd, work, ...args] = process.argv.slice(2);
if (cmd === undefined || work === undefined) throw new Error("usage: node drive.ts <command> <work dir> [args]");
const read = (f: string): string => readFileSync(`${work}/${f}`, "utf8");
const adminToken = (): string => read("admin.env").split("=")[1]!.trim();

let n = 0;
type Answer = { status: number; data: Record<string, unknown>; error?: { code?: string; message?: string } };
async function call(base: string, token: string | null, cap: string, input: Record<string, unknown>): Promise<Answer> {
  const r = await fetch(`${base}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ idempotencyKey: `trial:${Date.now()}:${n++}`, ...input }),
  });
  const b = (await r.json().catch(() => ({}))) as { data?: Record<string, unknown>; error?: Answer["error"] };
  return { status: r.status, data: b.data ?? {}, ...(b.error ? { error: b.error } : {}) };
}
async function signIn(space: string, base: string): Promise<string> {
  const owner = read(`${space}/OWNER.txt`);
  const username = /^Username: (.+)$/m.exec(owner)?.[1] ?? /user(?:name)?:\s*(\S+)/i.exec(owner)?.[1];
  const password = /^Password: (.+)$/m.exec(owner)?.[1];
  const r = await call(base, null, "identity.sign_in", { username, password, deviceName: "License trial", deviceClass: "web" });
  const token = (r.data["token"] ?? (r.data["session"] as Record<string, unknown> | undefined)?.["token"]) as string | undefined;
  if (token === undefined) throw new Error(`sign in failed: HTTP ${r.status} ${r.error?.code ?? ""}`);
  return token;
}
const show = (label: string, a: Answer, keys: string[] = []): void => {
  const said = keys.map((k) => `${k}=${JSON.stringify(a.data[k])}`).join(" ");
  console.log(`  ${label}: HTTP ${a.status}${a.error ? ` ${a.error.code}: ${a.error.message}` : ""} ${said}`.trimEnd());
};

if (cmd === "admin") {
  const [base, path, json] = args;
  const r = await fetch(`${base}${path}`, {
    method: json === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${adminToken()}`, "content-type": "application/json" },
    ...(json === undefined ? {} : { body: json }),
  });
  process.stdout.write(await r.text());
} else {
  const [space, base, value] = args as [string, string, string?];
  const token = await signIn(space, base);
  if (cmd === "status") {
    const a = await call(base, token, "license.status", {});
    show("license.status", a, ["state", "customer", "seats", "graceDaysLeft", "notice", "lastTry"]);
    if (typeof a.data["spaceKey"] === "string") writeFileSync(`${work}/${space}/space-key`, a.data["spaceKey"]);
    writeFileSync(`${work}/${space}/license-state`, `${String(a.data["state"])} ${String(a.data["expiresAt"] ?? "")}`);
  } else if (cmd === "work") {
    // what a license pays for: a new task
    const me = await call(base, token, "identity.whoami", {});
    const id = (me.data["principal"] as { id?: string } | undefined)?.id;
    show("tasks.create", await call(base, token, "tasks.create", { title: "License trial task", assigned: { kind: "person", id } }));
  } else if (cmd === "activate") show("license.activate", await call(base, token, "license.activate", { code: value }), ["state"]);
  else if (cmd === "install") show("license.install", await call(base, token, "license.install", { file: read(value!) }), ["state"]);
  else if (cmd === "checklist") {
    const a = await call(base, token, "home.checklist", {});
    console.log(`  home.checklist: HTTP ${a.status} ${((a.data["items"] ?? []) as { key: string }[]).map((i) => i.key).slice(0, 3).join(", ")}`);
  } else throw new Error(`unknown command ${cmd}`);
}
