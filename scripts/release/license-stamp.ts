#!/usr/bin/env node
// Turns kernel/src/license/build.ts into a release build: kind "release" and Vyre's public license key, taken from the build
// input VYRE_LICENSE_PUBKEY. The key never lives in the repository. The release job runs this on the staged copy of the
// server before it is packed. It refuses when the key is missing or not an Ed25519 public key, and when the file is not in
// its development form, so a build can never be stamped half way or twice.
import { createHash, createPublicKey, generateKeyPairSync } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The three lines of the development form, with the line ending of the checkout: git on Windows may write CRLF. */
const DEVELOPMENT_FORM = /^  kind: "development",(\r?\n)  vyreKey: "",\1  licenseUrl: "",\1/gm;
const URL_SHAPE = /^https:\/\/[A-Za-z0-9.-]+(:\d+)?(\/[A-Za-z0-9._~\/-]*)?$/;
const KEY_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export class StampError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StampError";
  }
}

export function stampBuild(source: string, vyreKey: string | undefined, licenseUrl: string | undefined): string {
  if (licenseUrl === undefined || !URL_SHAPE.test(licenseUrl))
    throw new StampError("VYRE_LICENSE_URL is missing or is not an https address.");
  if (vyreKey === undefined || !isEd25519Key(vyreKey))
    throw new StampError("VYRE_LICENSE_PUBKEY is missing or is not a 32 byte Ed25519 public key in base64url.");
  if ([...source.matchAll(DEVELOPMENT_FORM)].length !== 1)
    throw new StampError("kernel/src/license/build.ts is not in its development form, so it was not stamped.");
  return source.replace(DEVELOPMENT_FORM, (_, eol: string) => `  kind: "release",${eol}  vyreKey: "${vyreKey}",${eol}  licenseUrl: "${licenseUrl}",${eol}`);
}

/** The fingerprint the release job is given for the key: the SHA-256 of the raw public key, base64url. */
export const fingerprintOf = (key: string): string => createHash("sha256").update(Buffer.from(key, "base64url")).digest("base64url");

/** True when the key is a real Ed25519 public key, not just 43 characters of the right alphabet. */
export function isEd25519Key(key: string): boolean {
  if (!KEY_SHAPE.test(key)) return false;
  try {
    createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(key, "base64url")]), format: "der", type: "spki" });
    return true;
  } catch {
    return false;
  }
}

/** The release check: the file is a release, its key is an Ed25519 key whose fingerprint is the one the release job was given, and its address is https. */
export function checkStamped(source: string, fingerprint: string | undefined): boolean {
  const key = /vyreKey: "([^"]*)"/.exec(source)?.[1];
  const url = /licenseUrl: "([^"]*)"/.exec(source)?.[1];
  return (
    source.includes(`kind: "release"`) &&
    key !== undefined && isEd25519Key(key) &&
    fingerprint !== undefined && fingerprint === fingerprintOf(key) &&
    url !== undefined && URL_SHAPE.test(url)
  );
}

export interface ReleaseInputs {
  pubkey: string;
  url: string;
  fingerprint: string;
  /** True for a practice run with nothing set: the key was made here and thrown away. */
  throwaway: boolean;
}

/** Where a practice build points when no service is set up: a name that can never resolve. */
const PRACTICE_URL = "https://license.invalid";

/**
 * What the first job of a release checks before anything is built: Vyre's public key, its fingerprint (given separately, so a
 * mistyped or swapped key is caught) and the service address. A practice run with none of the three gets a throwaway key.
 */
export function releaseInputs(env: Readonly<Record<string, string | undefined>>, practice: boolean): ReleaseInputs {
  const pubkey = env["VYRE_LICENSE_PUBKEY"] ?? "";
  const url = env["VYRE_LICENSE_URL"] ?? "";
  const fingerprint = env["VYRE_LICENSE_PUBKEY_FINGERPRINT"] ?? "";
  if (practice && pubkey === "" && url === "" && fingerprint === "") {
    const der = generateKeyPairSync("ed25519").publicKey.export({ format: "der", type: "spki" });
    const made = der.subarray(der.length - 32).toString("base64url");
    return { pubkey: made, url: PRACTICE_URL, fingerprint: fingerprintOf(made), throwaway: true };
  }
  if (!URL_SHAPE.test(url)) throw new StampError("VYRE_LICENSE_URL is missing or is not an https address.");
  if (!isEd25519Key(pubkey)) throw new StampError("VYRE_LICENSE_PUBKEY is missing or is not a 32 byte Ed25519 public key in base64url.");
  if (fingerprint !== fingerprintOf(pubkey)) throw new StampError("VYRE_LICENSE_PUBKEY_FINGERPRINT is missing or does not match VYRE_LICENSE_PUBKEY.");
  return { pubkey, url, fingerprint, throwaway: false };
}

export function main(argv: readonly string[], env: Readonly<Record<string, string | undefined>>): number {
  if (argv[0] === "--check") {
    const ok = argv[1] !== undefined && checkStamped(readFileSync(argv[1], "utf8"), env["VYRE_LICENSE_PUBKEY_FINGERPRINT"]);
    if (!ok) console.error("This build is not stamped as a release, so it must not be published.");
    return ok ? 0 : 1;
  }
  if (argv[0] === "--inputs") {
    try {
      const i = releaseInputs(env, argv[1] === "--practice");
      if (i.throwaway) console.error("Practice run with no license key set: this build gets a throwaway key and cannot be licensed.");
      console.log(`pubkey=${i.pubkey}\nurl=${i.url}\nfingerprint=${i.fingerprint}`);
      return 0;
    } catch (e) {
      console.error(`${e instanceof StampError ? e.message : "The license inputs could not be read."} A release that cannot check a license must not be built (docs/release/license-key.md).`);
      return 1;
    }
  }
  const file = argv[0];
  if (file === undefined) {
    console.error("usage: node scripts/release/license-stamp.ts <path to the staged kernel/src/license/build.ts>");
    return 2;
  }
  try {
    writeFileSync(file, stampBuild(readFileSync(file, "utf8"), env["VYRE_LICENSE_PUBKEY"], env["VYRE_LICENSE_URL"]));
    return 0;
  } catch (e) {
    console.error(e instanceof StampError ? e.message : "The build file could not be stamped.");
    return 1;
  }
}

// compared as real paths: a URL string never matches a Windows path or a folder with a space, and the command would then do nothing and succeed
if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2), process.env));
