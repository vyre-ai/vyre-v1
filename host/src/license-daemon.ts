// Everything the daemon needs from the license, built in one place so daemon.ts changes by a few lines: the keeper, the
// activation, the door hook, the Settings drivers, and the renewal tick. In a release build the service address and Vyre's key
// are the ones stamped into the build; the dev flag is refused there (kernel/src/license/dev.ts).
import path from "node:path";
import { BUILD } from "../../kernel/src/license/build.ts";
import { devFlagFrom, isRelease } from "../../kernel/src/license/dev.ts";
import type { BuildInfo } from "../../kernel/src/license/dev.ts";
import { createLicenseKeeper } from "../../kernel/src/license/keeper.ts";
import type { LicenseState } from "../../kernel/src/license/rule.ts";
import { createActivation } from "./license-activate.ts";
import type { Send } from "./license-activate.ts";
import { createLicenseSend } from "./license-client.ts";
import type { LicenseFetch } from "./license-client.ts";
import { createLicenseDoor } from "./license-door.ts";
import { fileKeyValue } from "./license-kv.ts";
import { createLicenseHost } from "./seams/license.ts";

export interface DaemonLicenseDeps {
  /** The Space's data folder; the license state is one file in it. */
  dir: string;
  rootKey: Uint8Array | string;
  clock: { now(): number; monotonic?(): number };
  version: string;
  /** How many people the Space has now. */
  seats(): number;
  /** One person on their own computer (host/src/license-free.ts). */
  free?(): boolean;
  env: Readonly<Record<string, string | undefined>>;
  /** The guarded fetch. A test passes a stand-in. */
  fetch: LicenseFetch;
  build?: BuildInfo & { licenseUrl?: string };
  /** A test may pass its own way to Vyre. */
  send?: Send;
  notify?(text: string): void;
  /** A renewal brought back a license that works again: what waited for one is answered. */
  changed?(state: LicenseState): Promise<void>;
}

export function createDaemonLicense(d: DaemonLicenseDeps) {
  // Build, key, dev flag and way to Vyre come only from the stamped build and the environment. A test may pass its own, and a release
  // build refuses to take them: nothing handed in at run time can swap the key or the address.
  if (isRelease(BUILD) && (d.build !== undefined || d.send !== undefined)) throw new Error("A release build takes its license key and address only from its stamp.");
  const build = d.build ?? BUILD;
  const kv = fileKeyValue(path.join(d.dir, "license.json"));
  const keeper = createLicenseKeeper({
    kv,
    rootKey: d.rootKey,
    clock: d.clock,
    build,
    devFlag: devFlagFrom(d.env),
    ...(d.free ? { free: d.free } : {}),
    ...(d.notify ? { notify: (n) => d.notify?.(n.text) } : {}),
  });
  // A development build with no address set has no way out: the Space reports offline and carries on.
  const url = build.licenseUrl ?? "";
  const send: Send =
    d.send ?? (url === "" ? async () => Promise.reject(new Error("no license service address in this build")) : createLicenseSend({ baseUrl: url, fetch: d.fetch }));
  const activation = createActivation({ keeper, clock: d.clock, kv, rootKey: d.rootKey, send, seats: d.seats, version: d.version });
  let last: string | null = null; // null after a start: what waited while the second person left is told once more rather than never
  return {
    keeper,
    activation,
    door: createLicenseDoor(keeper),
    host: createLicenseHost({ keeper, activation }),
    /** Called on a timer by the daemon. Renews when due; the activation keeps its own gap. */
    async renewTick(o?: { starting?: boolean }): Promise<void> {
      const before = keeper.status().state;
      await activation.renewTick(o);
      const after = keeper.status().state;
      // it becomes free when the second person is gone, at any time between two ticks
      const freeNow = after === "free" && last !== "free";
      last = after;
      if (freeNow || (after !== before && (after === "active" || after === "grace"))) await d.changed?.(after);
    },
  };
}
