// Development mode: a Space started with the dev flag on a developer's machine runs without a license. A release build
// refuses the flag outright, at start, with a plain message. It does not ignore it: a flag that is quietly dropped would
// leave a customer thinking it worked.
export interface BuildInfo {
  readonly kind: "development" | "release";
  readonly vyreKey: string;
  readonly licenseUrl?: string;
}

export class DevModeRefused extends Error {
  constructor() {
    super("This is a release build of Vyre, so it will not start without a license. Remove the development flag and enter your license code in Settings.");
    this.name = "DevModeRefused";
  }
}

/** A build is a release when it says so, or when it carries Vyre's key. Either alone is enough. */
export const isRelease = (b: BuildInfo): boolean => b.kind !== "development" || b.vyreKey !== "" || (b.licenseUrl ?? "") !== "";

/** Whether this Space runs in development mode. Throws in a release build when the flag is set. */
export function devModeFor(flag: boolean, build: BuildInfo): boolean {
  if (!flag) return false;
  if (isRelease(build)) throw new DevModeRefused();
  return true;
}

/** The environment name that turns the flag on. Anything but exactly "1" is off. */
export const DEV_FLAG_ENV = "VYRE_DEV_LICENSE";
export const devFlagFrom = (env: Readonly<Record<string, string | undefined>>): boolean => env[DEV_FLAG_ENV] === "1";
