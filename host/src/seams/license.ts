// The host side of the license module going live: builds the drivers the module takes in configureLicense from the kernel's
// keeper and the activation. Layer rule (boundaries.json): host never imports a module, so the daemon registers
// `createLicenseHost` under the name `configureLicense`, as it does for updates (host/src/seams/updates.ts).
import type { LicenseKeeper } from "../../../kernel/src/license/keeper.ts";
import { LICENSE_SENDS_LINE } from "../license-activate.ts";
import type { Activation } from "../license-activate.ts";

export interface LicenseHostDeps {
  keeper: LicenseKeeper;
  activation: Activation;
}

export function createLicenseHost(d: LicenseHostDeps) {
  return {
    sends: LICENSE_SENDS_LINE,
    view() {
      const s = d.keeper.status();
      return {
        state: s.state,
        customer: s.customer,
        seats: s.seats,
        features: s.features,
        expiresAt: s.expiresAt,
        graceDaysLeft: s.graceDaysLeft,
        notice: s.notice,
        spaceKey: s.spaceKey,
        lastTry: d.activation.last(),
      };
    },
    async activate(code: string): Promise<{ ok: true } | { ok: false; offline: boolean; text: string }> {
      const o = await d.activation.activate(code);
      return o.ok ? { ok: true } : { ok: false, offline: o.reason === "offline", text: o.text };
    },
    install(file: string): { ok: true } | { ok: false; text: string } {
      const r = d.keeper.install(file);
      return r.ok ? { ok: true } : { ok: false, text: r.text };
    },
  };
}
