// The sign-in files a crash left behind (modules/engine/left-signins.ts), cleared at the start. Such a file can be the only good copy: the CLI may have refreshed its sign-in just before the crash, and the
// refresh token the Vault holds is then used up. So the Vault is asked first (vault.signin_left): it keeps a newer sign-in of the same account, and says whether the file may go. While the person's
// Vault is closed nobody can tell, so the file waits and is asked about again until they are back. Which file of whom went or waits is written in the log, never what was in it.
import type { ReadBack } from "./signin-refresh.ts";

interface Left {
  person: string;
  files: ReadBack;
  signinNo?: string;
  clear(): boolean;
}

export function createLeftSignins(d: {
  find(): Left[];
  ask(asker: string, files: ReadBack, signinNo?: string): Promise<{ clear: boolean; reason: string }>;
  log(level: number, msg: string, attrs: Record<string, unknown>): void;
}): { run(): Promise<void> } {
  let waiting = true;
  let busy = false;
  const said = new Set<string>();
  const one = async (left: Left): Promise<boolean> => {
    const about = { personId: left.person, files: Object.keys(left.files) };
    let reason = "in_use";
    try {
      const answer = await d.ask(left.person, left.files, left.signinNo);
      reason = answer.reason;
      if (answer.clear && left.clear()) {
        d.log(30, "a sign-in file left behind by a crash was cleared", { ...about, reason });
        return true;
      }
    } catch (e) {
      const x = e as { error?: { code?: unknown }; code?: unknown } | null;
      const code = x?.error?.code ?? x?.code;
      reason = typeof code === "string" ? code : "failed";
    }
    const key = JSON.stringify([about, reason]);
    if (!said.has(key)) d.log(40, "a sign-in file left behind by a crash waits", { ...about, reason });
    said.add(key);
    return false;
  };
  return {
    /** Look once; after a look that left nothing waiting, never again: from then on every engine clears its own. */
    async run() {
      if (!waiting || busy) return;
      busy = true;
      try {
        let all = true;
        for (const left of d.find()) all = (await one(left)) && all;
        waiting = !all;
      } catch (e) {
        d.log(40, "sign-in files left behind could not be looked for", { error: (e as Error).name });
      } finally {
        busy = false;
      }
    },
  };
}
