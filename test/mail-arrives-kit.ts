// Mail reaches a shared mailbox from a provider, and no live test has one. While `send` runs, the shared boxes count as their maker's own, the one hand-in the rule allows; then they are shared again.
import type { Daemon } from "../host/src/daemon/daemon.ts";

export async function mailArrives<T>(d: Daemon, send: () => Promise<T>): Promise<T> {
  const boxes = d.db!.all<{ id: string }>("SELECT id FROM mail_mailbox WHERE kind = 'shared'");
  const mark = (kind: "shared" | "personal"): void => {
    for (const box of boxes) d.db!.run("UPDATE mail_mailbox SET kind = ? WHERE id = ?", kind, box.id);
  };
  mark("personal");
  try {
    return await send();
  } finally {
    mark("shared");
  }
}
