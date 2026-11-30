// The used team Space the second polish sweep (rc.45) looks at: contacts, projects, folders and Vault items. One seed, three walks (each stays inside the 120 s file cap).
import { unlockVault } from "./mail-world.ts";
import { open, seat, shoot } from "./mail-browser.ts";
import type { Screens } from "./mail-browser.ts";

export const OUT = "shots-evidence/polish-sweep2";

export async function seedUsedSpace(s: Screens): Promise<Screens["world"]> {
  const w = s.world;
  await unlockVault(w);
  const names = ["Dana Fox", "Omar Reyes", "Lena Park", "Marcus Webb", "Priya Nair", "Tom Alvarez"];
  for (const [i, name] of names.entries())
    await w.owner
      .ok("records.create", {
        type: "contact",
        fields: { name, email: `${name.split(" ")[0]!.toLowerCase()}@example.test` },
        idempotencyKey: `sw-c-${i}`,
      })
      .catch(() => undefined);
  for (const [i, title] of ["Rivera account", "Website rebuild", "Q4 filings"].entries())
    await w.owner.ok("projects.create", { type: "project", title, idempotencyKey: `sw-p-${i}` }).catch(() => undefined);
  const tree = (await w.owner.ok("files.tree", {}).catch(() => ({ roots: [] }))) as {
    roots: Array<{ key: string; folderId?: string }>;
  };
  const root = tree.roots.find((r) => r.key === "personal" && r.folderId !== undefined)?.folderId;
  tree.roots.find((r) => r.folderId !== undefined && r.key !== "personal")?.folderId ??
    tree.roots.find((r) => r.folderId !== undefined)?.folderId;
  for (const [i, name] of ["Contracts", "Invoices", "Client intake"].entries())
    if (root)
      await w.owner
        .ok("files.folder.create", { parentId: root, name, idempotencyKey: `sw-f-${i}` })
        .catch(() => undefined);
  const folder = await w.owner
    .ok("vault.folders.create", { name: "Accounts", scope: "mine" })
    .catch(() => ({ folder: { id: "" } }));
  for (const [i, item] of ["Stripe live key", "Mailgun domain", "Bank portal login"].entries())
    await w.owner
      .ok("vault.item.put", {
        folderId: folder.folder.id,
        name: item,
        kind: i === 2 ? "login" : "api_key",
        fields: [{ key: "value", value: `sw-secret-${i}`, secret: true }],
        idempotencyKey: `sw-v-${i}`,
      })
      .catch(() => undefined);
  return w;
}

export async function sweepSeat(s: Screens, w: Screens["world"]) {
  const me = await seat(s, w.owner, "Owner");
  const go = async (route: string, name: string, ready?: string): Promise<void> => {
    await open(me, s, route);
    if (ready) await me.page.getByTestId(ready).first().waitFor({ timeout: 20_000 });
    await me.page.waitForTimeout(1200);
    await shoot(me.page, OUT, name);
  };
  return { me, go };
}
