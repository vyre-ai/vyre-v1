// Which program is under a point on the agent's computer (input.py, op "app"): the program the person's rule for a program names. Run against a stand-in for the X library, since the build box has no X
// server: windows with a stacking order, a size, a viewable flag and a class on the program's own window inside a window manager's frame.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const INPUT = fileURLToPath(new URL("../../../images/agent-computer/agentd/input.py", import.meta.url));

const STUB: Record<string, string> = {
  "Xlib/__init__.py": "",
  "Xlib/X.py": "IsViewable = 2\nIsUnmapped = 0\nButtonPress = 4\nButtonRelease = 5\nMotionNotify = 6\nKeyPress = 2\nKeyRelease = 3\n",
  "Xlib/XK.py": "def string_to_keysym(s):\n    return 1\n",
  "Xlib/ext/__init__.py": "",
  "Xlib/ext/xtest.py": "def fake_input(*a, **k):\n    pass\n",
  "Xlib/display.py": [
    "class W:",
    "    def __init__(self, geo, cls=None, title='', children=(), viewable=True):",
    "        self.geo, self.cls, self.title, self.kids, self.viewable, self.parent = geo, cls, title, list(children), viewable, None",
    "        for k in self.kids:",
    "            k.parent = self",
    "    def query_tree(self):",
    "        me = self",
    "        class T:",
    "            children = me.kids",
    "            parent = me.parent",
    "        return T()",
    "    def get_attributes(self):",
    "        me = self",
    "        class A:",
    "            map_state = 2 if me.viewable else 0",
    "        return A()",
    "    def get_geometry(self):",
    "        x, y, w, h = self.geo",
    "        class G:",
    "            pass",
    "        g = G()",
    "        g.x, g.y, g.width, g.height = x, y, w, h",
    "        return g",
    "    def get_wm_class(self):",
    "        return self.cls",
    "    def get_wm_name(self):",
    "        return self.title",
    "    def query_pointer(self):",
    "        class P:",
    "            root_x = 0",
    "            root_y = 0",
    "        return P()",
    "mail_prog = W((0, 0, 10, 10), ('mail', 'Thunderbird'), 'Inbox')",
    "mail = W((0, 0, 100, 100), None, '', [mail_prog])",
    "web_prog = W((0, 0, 10, 10), ('chromium', 'Chromium'), 'Shop')",
    "web = W((50, 50, 100, 100), None, '', [web_prog])",
    "hidden = W((0, 0, 400, 400), ('x', 'Hidden'), '', [], False)",
    "root = W((0, 0, 400, 400), None, '', [mail, web, hidden])",
    "class _Display:",
    "    def screen(self):",
    "        me = self",
    "        class S:",
    "            pass",
    "        s = S()",
    "        s.root = root",
    "        return s",
    "    def keysym_to_keycode(self, k):",
    "        return 1",
    "    def keysym_to_keycodes(self, k):",
    "        return []",
    "    def get_input_focus(self):",
    "        class F:",
    "            focus = mail_prog",
    "        return F()",
    "    def sync(self):",
    "        pass",
  ].join("\n") + "\n_D = _Display()\ndef Display():\n    return _D\n",
};


async function ask(reqs: Array<Record<string, unknown>>): Promise<Array<Record<string, unknown>>> {
  const dir = mkdtempSync(path.join(os.tmpdir(), "xlib-stub-"));
  for (const [f, text] of Object.entries(STUB)) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), text);
  }
  const p = spawn("python3", [INPUT], { env: { ...process.env, PYTHONPATH: dir }, stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  let err = "";
  p.stdout.on("data", (c: Buffer) => (out += c.toString("utf8")));
  p.stderr.on("data", (c: Buffer) => (err += c.toString("utf8")));
  for (const [i, r] of reqs.entries()) p.stdin.write(JSON.stringify({ ...r, id: i + 1 }) + "\n");
  p.stdin.end();
  await new Promise((ok) => p.on("close", ok));
  assert.equal(err, "", err);
  return out
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

test("S: the program under a point is the top window that is on screen, found through the window manager's frame; with no point it is the program with the keyboard", async () => {
  const r = await ask([
    { op: "app", x: 10, y: 10 },
    { op: "app", x: 60, y: 60 },
    { op: "app", x: 300, y: 300 },
    { op: "app" },
  ]);
  assert.deepEqual(r.map((x) => [x["ok"], x["app"], x["title"]]), [
    [true, "Thunderbird", "Inbox"],
    [true, "Chromium", "Shop"],
    [true, "", ""],
    [true, "Thunderbird", "Inbox"],
  ]);
});
