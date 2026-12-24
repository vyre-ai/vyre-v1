// Wherever a person reads who did something, they read a name or a plain word, never a stored id: the host's own services (svc_host) read "Vyre".
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { whoName } from "../../../../../lib/who.ts";
import { nameOr, unnamed } from "./names.ts";
import { agentName } from "../../../../../ui/src/v2/view/dom.ts";
import { nameOf as goalName } from "../../../../../ui/src/v2/goal/view.ts";
import { nameOf as phoneName } from "../../../../../ui/src/v2/phone/threads.ts";
import { nameOf as roomName } from "../../../../../ui/src/v2/room/view.ts";

const SERVICES = ["svc_host", "svc_engine", "svc_sync", "svc_0123456789abcdef0123456789abcdef"];

test("every screen's way of naming who did it reads Vyre for the system, also when the directory only has the id as its name", () => {
  for (const id of SERVICES) {
    const shown = [
      whoName(id),
      whoName(id, id),
      unnamed(id),
      nameOr(undefined, id),
      nameOr(id, id),
      agentName(id),
      goalName({ snap: { names: {} } } as unknown as Parameters<typeof goalName>[0], id),
      phoneName(id),
      roomName({ me: "usr_me", people: new Map() } as unknown as Parameters<typeof roomName>[0], id),
    ];
    assert.deepEqual([...new Set(shown)], ["Vyre"], id);
  }
});

test("a real name is kept, and a person or agent with none in hand is a plain word", () => {
  assert.equal(whoName("usr_abc", "Alina Ashby"), "Alina Ashby");
  assert.equal(whoName("usr_abc"), "Someone");
  assert.equal(whoName("agt_abc", "agt_abc"), "An agent");
  assert.equal(whoName("shared"), "shared");
});

const ROOT = join(import.meta.dirname, "../../../../..");
const files = (dir: string): string[] =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === "tests" ? [] : files(p);
    return /\.tsx?$/.test(e.name) && !/test|sample|fixture|demo/.test(e.name) ? [join(ROOT, p)] : [];
  });
// a lookup that falls back to the id it looked up: `names[id] ?? id`, `.get(id)?.name ?? id`, `(id) => id`
const RAW = [
  /\b\w*(?:[Nn]ames|NAMES|AG|AGN)\b[^;]{0,12}\[(\w+(?:\.\w+)?)\] \?\? \1\b(?![.\w(])/,
  /[.\w]+\.(?:find|get)\(.*\b(\w+)\)\??\.name \?\? \1\b(?![.\w(])/,
  /nameOf\??(?:: \(id: string\) => string)? = \(id\) => id\b/,
];
// these look up things that are not people (projects, roles, places, brands, skins, accounts), so an unknown one is not "who did it"
const NOT_PEOPLE = ["ui/src/v2/run/live.ts", "apps/app/src/console/pages/Agents.tsx", "apps/app/src/places/files/mounts/icons.tsx", "apps/app/src/shell/report/ReportHost.tsx", "apps/app/src/places/settings/Appearance.tsx", "apps/app/src/places/vault/providers/pick.ts"];

test("no list or page falls back to the stored id when it has no name for it", () => {
  const found: string[] = [];
  for (const f of [...files("ui/src/v2"), ...files("apps/app/src")]) {
    const at = relative(ROOT, f);
    if (NOT_PEOPLE.includes(at)) continue;
    readFileSync(f, "utf8").split("\n").forEach((line, i) => {
      if (RAW.some((r) => r.test(line))) found.push(`${at}:${i + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
  assert.deepEqual(found, []);
});
