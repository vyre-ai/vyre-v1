// Somebody kept out of a closed project, and their agent, can not write into its folder by any way of saving a made thing. Nothing is asked about it (a question would say the folder is there), so the save itself has to refuse.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, connect, seededDir } from "./memory-live-kit.ts";
import { looks, okAs, providerFetch } from "./vault-turn-asker-kit.ts";
import { closedProject } from "./project-closed-answers.kit.ts";
import { session } from "./private-answers-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

test("an outsider's agent saves a PDF and a filled document into its own person's folder, and into a closed project's folder not at all", { timeout: 115_000 }, async () => {
  const d = await boot(seededDir(), looks, undefined, { providerFetch, session } as never);
  try {
    await connect(d);
    const place = await closedProject(d);
    const noah = async (cap: string, input: object): Promise<Any> => okAs(d, "usr_noah", cap, { ...input });
    const own = ((await noah("files.tree", {})).roots as Any[]).find((r) => r.key === "personal").folderId as string;
    const source = (await noah("files.create", { folderId: own, name: "offer.md", content: { text: "# Offer\nplain words" } })).file.fileId as string;
    await noah("documents.mark_template", { fileId: source, isTemplate: true });
    const agent = place.who[1]!;
    let n = 0;
    const ask = async (cap: string, input: object): Promise<number> =>
      (await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${agent}` }, body: JSON.stringify({ idempotencyKey: `cfs-${++n}`, ...input }) })).status;
    const inside = (id: string): number => (d.db!.all("SELECT COUNT(*) AS n FROM files_file WHERE folder_id = ?", id)[0] as { n: number }).n;
    const ways: [string, (folder: string) => object][] = [
      ["documents.make_pdf", (folder) => ({ fileId: source, intoFolderId: folder })],
      ["documents.fill", (folder) => ({ templateFileId: source, intoFolderId: folder, values: {} })],
      ["files.create", (folder) => ({ folderId: folder, name: "note.md", content: { text: "x" } })],
    ];
    for (const [cap, input] of ways) {
      assert.equal(await ask(cap, input(own)), 200, `${cap} works in the person's own folder`);
      for (const [what, folder] of place.targets["folder"]!) {
        const before = inside(folder);
        const status = await ask(cap, input(folder));
        assert.ok(status >= 400, `${cap} into ${what} answered ${status}`);
        assert.equal(inside(folder), before, `${cap} wrote into ${what}`);
      }
    }
  } finally {
    await d.stop();
  }
});
