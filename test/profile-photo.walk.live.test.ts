// An invited member uploads a profile photo in the real app (#871, rc.45): Settings, Profile, Choose, a picture from the person's computer. The photo is saved in the member's own Personal folder, which is made when
// they join (and, for a member who joined before, the first time they use it), and the Photo row shows it with no "personal folder" line. Needs VYRE_APP_DIST and Chromium.
import test from "node:test";
import assert from "node:assert/strict";
import { encodePng } from "../lib/png.ts";
import { bootScreens, browserOrSkip, open, seat, shoot } from "./support/mail-browser.ts";

const DIR = "shots-evidence/profile-photo";

/** A small picture with a face-sized blob, as a real file a person would pick. */
function picture(): Buffer {
  const [w, h] = [256, 256];
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const dx = x - 128,
        dy = y - 128;
      const inside = dx * dx + dy * dy < 90 * 90;
      data[i] = inside ? 232 : 40;
      data[i + 1] = inside ? 160 : 80;
      data[i + 2] = inside ? 60 : 200;
      data[i + 3] = 255;
    }
  return Buffer.from(encodePng({ width: w, height: h, data }));
}

test("an invited member chooses a profile photo and it is saved and shown", { timeout: 200_000 }, async (t) => {
  const env = await browserOrSkip();
  if (typeof env === "string") {
    t.skip(env);
    return;
  }
  const s = await bootScreens({ kind: "team" }, env);
  try {
    const mia = await s.world.join("mia");
    const me = await seat(s, mia, "Member");
    await me.page.setViewportSize({ width: 1440, height: 900 });
    await open(me, s, "/settings?skin=paper");
    await me.page.getByTestId("settings-place").waitFor({ timeout: 30_000 });
    await me.page.getByTestId("row-page-profile").click();
    await me.page.getByTestId("page-profile").waitFor({ timeout: 20_000 });
    await shoot(me.page, DIR, "01-profile-before");
    const [chooser] = await Promise.all([
      me.page.waitForEvent("filechooser", { timeout: 15_000 }),
      me.page.getByTestId("choose-photo").click(),
    ]);
    await chooser.setFiles({ name: "mia.png", mimeType: "image/png", buffer: picture() });
    // saved: the row offers Remove, and says nothing about a personal folder
    await me.page.getByText("Remove", { exact: true }).first().waitFor({ timeout: 20_000 });
    const text = await me.page.getByTestId("page-profile").innerText();
    assert.ok(!/personal folder/i.test(text), `no folder line: ${text.slice(0, 300)}`);
    await shoot(me.page, DIR, "02-profile-photo-saved");
    // and the server holds it: the Photo setting names a file, which sits in the member's own Personal folder
    const list = (await mia.ok("settings.list", { page: "profile" })) as {
      rows: Array<{ key: string; value?: unknown }>;
    };
    const photo = list.rows.find((r) => r.key === "profile.photo");
    assert.match(String(photo?.value ?? ""), /^fil_/, "the profile names the photo file");
    const tree = (await mia.ok("files.tree", {})) as {
      roots: Array<{ key: string; folderId?: string; count: number }>;
    };
    assert.equal(
      tree.roots.find((r) => r.key === "personal")?.count,
      1,
      "the photo is in the member's Personal folder",
    );
  } finally {
    await s.close();
  }
});
