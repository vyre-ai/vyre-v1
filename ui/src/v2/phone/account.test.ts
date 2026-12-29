import test from "node:test";
import assert from "node:assert/strict";
import { viewAccount } from "./account.ts";
import { viewHome } from "./home.ts";

test("a Space whose sign-in ran out says so on its row; the others say only their name", () => {
  const html = viewAccount({ name: "Jordan Lee", email: "", away: false, spaces: [{ id: "a", n: "Northwind", current: true }, { id: "b", n: "Old Firm", current: false, here: true, signIn: true }] });
  const rows = html.split("data-a=\"switchspace\"").slice(1).map((r) => r.split("</button>")[0] ?? "");
  assert.equal(rows[0]?.includes("Sign in again"), false);
  assert.ok(rows[1]?.includes("Old Firm") && rows[1].includes("Sign in again"));
});

test("the face at the top is the signed-in person, not a sample one", () => {
  const html = viewAccount({ name: "Priya Shah", email: "", away: false, spaces: [] });
  assert.ok(html.split("<b>Priya Shah</b>")[0]?.includes(">PS</span>"));
});

test("light, dark and auto: three words, the chosen one marked", () => {
  const g = globalThis as { document?: unknown };
  const before = g.document;
  g.document = { documentElement: { getAttribute: (n: string) => (n === "data-look" ? "dark" : null) } };
  try {
    const signs = viewAccount({ name: "Priya Shah", email: "", away: false, spaces: [] }).split("data-a=\"look\"").slice(1).map((s) => s.split("</button>")[0] ?? "");
    assert.deepEqual(signs.map((s) => s.slice(s.indexOf(">") + 1)), ["Light", "Dark", "Auto"]);
    assert.deepEqual(signs.map((s) => s.includes("aria-pressed=\"true\"")), [false, true, false]);
  } finally {
    g.document = before;
  }
});

test("the short list under your picture has the same three words", () => {
  const home = { space: "Fresh Co", needs: 0, messages: 0, cards: [], placeholder: "" } as unknown as Parameters<typeof viewHome>[0];
  const menu = viewHome(home, "", "P", true).split("class=\"hm-mm\"")[1]?.split("class=\"scrs\"")[0] ?? "";
  assert.deepEqual([...menu.matchAll(/data-a="look" data-to="(\w+)"/g)].map((m) => m[1]), ["light", "dark", "device"]);
});

test("the line for Away says since when it is on", () => {
  const off = viewAccount({ name: "Priya Shah", email: "", away: false, spaces: [] });
  const on = viewAccount({ name: "Priya Shah", email: "", away: true, awaySince: "14:20", spaces: [] });
  assert.equal(off.includes("On since"), false);
  assert.ok(on.includes("On since 14:20"));
});
