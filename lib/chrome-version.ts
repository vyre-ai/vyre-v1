// The version Chrome reads from an extension's manifest. Chrome takes one to four dot-separated integers (each 0 to 65535) in `version` and nothing else; a release such as 1.0.0-rc.3 goes in
// `version_name`, which Chrome shows as it is. A prerelease number becomes the fourth integer (1.0.0-rc.3 is 1.0.0.3), so every release candidate has its own version. A release without a prerelease takes 99 as its fourth integer (1.0.0 is 1.0.0.99): Chrome reads a missing part as 0, so a plain 1.0.0 would sort BELOW 1.0.0.48
// (1.0.0-rc.48) and an installed rc would never update to the release. 99 is above every prerelease number the release counter allows (rc up to 58, beta up to 39). Used by the release pack
// (scripts/release/pack.ts) and by the desktop bundle (apps/desktop/src-tauri/stage-runtime.ts), so the zip people load and the folder the app installs say the same thing.
const RELEASE = /^(\d{1,5})\.(\d{1,5})\.(\d{1,5})(?:-([0-9A-Za-z.-]+))?$/;

/** The fourth integer of a release without a prerelease: above every prerelease of the same x.y.z (the release counter allows rc.1 to rc.58 and beta.1 to beta.39). */
const RELEASE_PART = 99;

export function chromeVersion(release: string): { version: string; version_name: string } {
  const m = RELEASE.exec(release);
  if (!m) throw new Error(`"${release}" is not a release version (1.2.3 or 1.2.3-rc.4)`);
  const core = [m[1], m[2], m[3]].map(Number);
  if (core.some((n) => n > 65535)) throw new Error(`"${release}" has a part above 65535, which Chrome does not accept`);
  if (m[4] === undefined) return { version: [...core, RELEASE_PART].join("."), version_name: release };
  const last = /(\d+)$/.exec(m[4]);
  const n = last ? Number(last[1]) : 0;
  if (n > 65535) throw new Error(`"${release}" has a prerelease number above 65535, which Chrome does not accept`);
  return { version: [...core, n].join("."), version_name: release };
}

/** The extension's manifest text with the release's version written in. Everything else in it is kept as it is. */
export function withReleaseVersion(manifestText: string, release: string): string {
  const manifest = JSON.parse(manifestText) as Record<string, unknown>;
  const v = chromeVersion(release);
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(manifest)) {
    if (k === "version") {
      out["version"] = v.version;
      out["version_name"] = v.version_name;
    } else if (k !== "version_name") out[k] = val;
  }
  return `${JSON.stringify(out, null, 2)}\n`;
}
