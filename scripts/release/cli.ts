// Command line for the release workflow:
//   node scripts/release/cli.ts counter <version>
//   node scripts/release/cli.ts bump <version> | --check
//   node scripts/release/cli.ts lineage <sha> <tag>
//   node scripts/release/cli.ts carried <last release> <next>    every repair made on the last release is also in <next>, else exit 1 and the files (scripts/release/carried.ts)
//   VYRE_SIGNING_KEY=<pkcs8 pem> node scripts/release/cli.ts pubkey [outfile]    prints the public half (hex) and its key id; with outfile writes {"publicKey","keyId"} for compiling into the servers
//   node scripts/release/cli.ts shots <sha>    a finished green shots.yml run (the browser walks) for <sha> or for a commit with the same files (scripts/release/shots-gate.ts): writes run= and tests= to GITHUB_OUTPUT; exits 1 when there is none (a practice run, DRYRUN=true, only says so; a beta, by VERSION, does not look and does not wait)
//   node scripts/release/cli.ts reuse <sha>    a finished main.yml run that ran the whole suite green on exactly <sha> (scripts/release/reuse.ts): writes run=, url= and tests= to GITHUB_OUTPUT, or run= empty; never fails for a missing run
//   node scripts/release/cli.ts assets <dir>    writes <channel>.json, <channel>.json.sig (and <channel>-<kind>... for the others) from <dir>/feed.json: the files attached to the GitHub Release
//   VYRE_SIGNING_KEY=<pkcs8 pem> node scripts/release/cli.ts sign <dir> <channel> <pinned-public-key-hex>
//   node scripts/release/cli.ts updater-digest <file>    the "<BLAKE2b-512 hex>  <name>" line for a desktop update artifact (written beside it by the desktop build)
//   VYRE_SIGNING_KEY=<pkcs8 pem> node scripts/release/cli.ts updater <dir> <version> <channel> <tag> <pinned-public-key-hex>
//     a minisign signature per *.b2 digest in <dir> and desktop-<channel>.json, the feed the desktop app reads (scripts/release/updater.ts)
//   node scripts/release/cli.ts updater-check <dir> <artifacts>    each update artifact in <artifacts> is the file the digest in <dir> was made from
//     dir holds releases.json ({ app?, server?, kits?, extension? } of { version, tarball, sha256 }); writes <dir>/feed.json with one signed entry per channel present.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { UPDATE_CHANNELS, buildEntries } from "./channels.ts";
import type { FeedEntry, Releases, UpdateChannel } from "./channels.ts";
import { assetsFor, feedBase } from "./feed.ts";
import {
  APP_TARBALL,
  EXTENSION_ZIP,
  KITS_TARBALL,
  packExtension,
  packFolder,
  packServer,
  serverTarball,
  releasesFrom,
} from "./pack.ts";
import type { ImageKey } from "./pack.ts";
import { imageHasChrome, stageBridge, stageChrome } from "./computer.ts";
import { GithubReleases, publishRelease, updateRolling } from "./publish.ts";
import { smokeRelease } from "./smoke.ts";
import { findReusable, wholeSuiteShards } from "./reuse.ts";
import { findShotsRun, walksHold } from "./shots-gate.ts";
import { checkDesktopArtifacts, digestLine, feedNotes, signDesktop } from "./updater.ts";
import { WHATS_NEW_FILE } from "../changelog/assemble.ts";
import { carried } from "./carried.ts";
import { lineage, newestStable } from "./lineage.ts";
import { SIGNING_KEY_ENV, keyId, publicKeyHexOf } from "./sign.ts";
import { bump, channelOfVersion, releaseCounter, tagVersion, versionProblems } from "./version.ts";

const run = (a: string[]): string =>
  execFileSync(a[0] ?? "", a.slice(1), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const isAncestor = (x: string, y: string): boolean => {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", x, y], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

/** `repoRoot`: the tree to read; a test passes its own copy so it never packs folders other tests are writing to at the same moment. */
export function main(argv: string[], repoRoot?: string): number {
  const [cmd, a, b, c] = argv;
  const root = repoRoot ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  try {
    switch (cmd) {
      case "counter":
        console.log(releaseCounter(a ?? ""));
        return 0;
      case "bump": {
        if (a === "--check") {
          const p = versionProblems(root);
          for (const l of p) console.error(`release: ${l}`);
          return p.length > 0 ? 1 : 0;
        }
        if (a === undefined) {
          console.error("usage: bump <version> | --check");
          return 2;
        }
        const r = bump(root, a);
        console.log(`release: ${r.from ?? "none"} -> ${r.to}`);
        return 0;
      }
      case "carried": {
        if (a === undefined || b === undefined) {
          console.error("usage: carried <last release> <next>");
          return 2;
        }
        const found = carried(root, a, b);
        if (found === "taken in") {
          console.log(`release: ${a} was already taken in, not compared with ${b}`);
          return 0;
        }
        const { compared, missing, unclear } = found;
        for (const f of missing) console.error(`release: ${b} lacks a repair of ${a}: ${f}`);
        for (const f of unclear) console.error(`release: ${b} and ${a} both changed the same place, look at it: ${f}`);
        if (missing.length + unclear.length > 0) return 1;
        console.log(`release: nothing of ${a} is missing in ${b}, ${compared} changed files compared`);
        return 0;
      }
      case "lineage": {
        if (a === undefined || b === undefined) {
          console.error("usage: lineage <sha> <tag>");
          return 2;
        }
        const published = run([
          "gh",
          "release",
          "list",
          "--limit",
          "100",
          "--json",
          "tagName,isPrerelease,isDraft",
          "-q",
          ".[]|select(.isPrerelease==false and .isDraft==false)|.tagName",
        ])
          .split("\n")
          .filter(Boolean);
        const prev = newestStable(published.filter((t) => t !== b));
        const problems = lineage({
          tag: b,
          prev,
          prevIsAncestor: prev !== null && isAncestor(`refs/tags/${prev}`, a),
          onHotfixBranch: isAncestor(a, `origin/hotfix/${b}`),
        });
        for (const p of problems) console.error(`release-lineage: ${p}`);
        return problems.length > 0 ? 1 : 0;
      }
      case "pubkey": {
        const pem = process.env[SIGNING_KEY_ENV] ?? "";
        if (pem === "") {
          console.error(`${SIGNING_KEY_ENV} is only set in the release environment`);
          return 2;
        }
        const publicKey = publicKeyHexOf(pem);
        if (a !== undefined)
          fs.writeFileSync(a, `${JSON.stringify({ publicKey, keyId: keyId(publicKey) }, null, 2)}\n`);
        console.log(`${publicKey} ${keyId(publicKey)}`);
        return 0;
      }
      case "sign": {
        const pem = process.env[SIGNING_KEY_ENV] ?? "";
        if (a === undefined || b === undefined || c === undefined || pem === "") {
          console.error(`usage: ${SIGNING_KEY_ENV}=<pkcs8 pem> sign <dir> <channel> <pinned-public-key-hex>`);
          return 2;
        }
        // one channel, or a comma list ("stable,beta"): a stable release is signed once for stable and once for beta, because the rolling channel-beta release is where beta servers and rc apps read
        const chans = b.split(",");
        if (!chans.every((ch) => (UPDATE_CHANNELS as readonly string[]).includes(ch))) {
          console.error(`release: channel must be one of ${UPDATE_CHANNELS.join(", ")}`);
          return 2;
        }
        const releases = JSON.parse(fs.readFileSync(path.join(a, "releases.json"), "utf8")) as Releases;
        const entries = chans.flatMap((ch) =>
          buildEntries({ channel: ch as UpdateChannel, releases, privateKeyPem: pem, pinnedPublicKey: c }),
        );
        fs.writeFileSync(path.join(a, "feed.json"), JSON.stringify(entries));
        console.log(`release: signed ${entries.map((e) => e.kind).join(", ") || "nothing"}`);
        return 0;
      }
      case "tag": {
        // tag <tag>: the version the tag names and its channel; refuses a tag that is not a release version or does not equal package.json
        const v = tagVersion(a ?? "");
        if (v === null) {
          console.error(`release: ${a ?? ""} is not a release tag (v1.2.3, v1.2.3-rc.1)`);
          return 1;
        }
        const pkg = (JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as { version?: string })
          .version;
        if (pkg !== v) {
          console.error(`release: the tag says ${v} and package.json says ${pkg ?? "nothing"}; bump first`);
          return 1;
        }
        console.log(`${v} ${channelOfVersion(v)}`);
        return 0;
      }
      case "pack": {
        // pack <dir> <version>: server (needs IMAGE_* env), app web export (APP_DIST), extension and kits, into <dir>; each only when its input is given
        if (a === undefined || b === undefined) {
          console.error(
            "usage: pack <dir> <version>   (env: VYRE_IMAGE[, VYRE_AGENT_IMAGE, VYRE_BROWSER_IMAGE, VYRE_WORKSPACE_IMAGE, VYRE_CONVERTER_IMAGE, VYRE_SANDBOX_IMAGE] APP_DIST)",
          );
          return 2;
        }
        fs.mkdirSync(a, { recursive: true });
        const images: Partial<Record<ImageKey, string>> = {};
        for (const k of [
          "VYRE_IMAGE",
          "VYRE_AGENT_IMAGE",
          "VYRE_BROWSER_IMAGE",
          "VYRE_WORKSPACE_IMAGE",
          "VYRE_CONVERTER_IMAGE",
          "VYRE_SANDBOX_IMAGE",
        ] as const) {
          const v = process.env[k];
          if (v) images[k] = v;
        }
        const made: string[] = [];
        if (images.VYRE_IMAGE) {
          packServer({ root, outDir: a, version: b, images });
          made.push(serverTarball(b));
        }
        const dist = process.env["APP_DIST"];
        if (dist) {
          packFolder({ dir: dist, outFile: path.join(a, APP_TARBALL), topName: "app-web" });
          made.push(APP_TARBALL);
        }
        packExtension({ dir: path.join(root, "apps/chrome"), outFile: path.join(a, EXTENSION_ZIP), release: b });
        made.push(EXTENSION_ZIP);
        packFolder({ dir: path.join(root, "kits"), outFile: path.join(a, KITS_TARBALL), topName: "kits" });
        made.push(KITS_TARBALL);
        fs.writeFileSync(path.join(a, "releases.json"), JSON.stringify(releasesFrom({ version: b, dir: a })));
        console.log(`release: packed ${made.join(", ")}`);
        return 0;
      }
      case "stage-chrome": {
        console.log(
          `release: staged ${stageChrome(root).length} Vyre for Chrome files into images/agent-computer/vyre-chrome`,
        );
        return 0;
      }
      case "stage-bridge": {
        console.log(`release: staged ${stageBridge(root)} into the Space browser build context`);
        return 0;
      }
      case "image-has-chrome": {
        if (a === undefined) {
          console.error("usage: image-has-chrome <image>");
          return 2;
        }
        imageHasChrome(a, stageChrome(root));
        console.log(`release: ${a} holds Vyre for Chrome`);
        return 0;
      }
      case "feed-base": {
        if (!(UPDATE_CHANNELS as readonly string[]).includes(a ?? "")) {
          console.error("usage: feed-base <stable|beta|nightly>");
          return 2;
        }
        console.log(feedBase(a as UpdateChannel));
        return 0;
      }
      case "updater-digest": {
        // updater-digest <file>: the "<BLAKE2b-512 hex>  <name>" line the desktop build writes beside an update artifact (the file itself never goes through sign)
        if (a === undefined) {
          console.error("usage: updater-digest <file>");
          return 2;
        }
        process.stdout.write(digestLine(a));
        return 0;
      }
      case "updater": {
        // VYRE_SIGNING_KEY=<pem> updater <dir> <version> <channel> <tag> <pinned-public-key-hex>: a minisign signature per digest in <dir> and desktop-<channel>.json (Tauri's feed), made with the release key
        const pem = process.env[SIGNING_KEY_ENV] ?? "";
        const pinned = argv[5];
        if (
          a === undefined ||
          b === undefined ||
          c === undefined ||
          argv[4] === undefined ||
          pinned === undefined ||
          pem === ""
        ) {
          console.error(
            `usage: ${SIGNING_KEY_ENV}=<pkcs8 pem> updater <dir> <version> <channel> <tag> <pinned-public-key-hex>`,
          );
          return 2;
        }
        if (!c.split(",").every((ch) => (UPDATE_CHANNELS as readonly string[]).includes(ch))) {
          console.error(`release: channel must be one of ${UPDATE_CHANNELS.join(", ")}`);
          return 2;
        }
        let whatsNew: unknown = null;
        try {
          whatsNew = JSON.parse(fs.readFileSync(path.join(root, WHATS_NEW_FILE), "utf8"));
        } catch {
          /* no What's new: the notes say the version */
        }
        const written = signDesktop({
          dir: a,
          version: b,
          channel: c,
          tag: argv[4],
          repo: process.env["GITHUB_REPOSITORY"] ?? "vyre-ai/vyre-v1",
          privateKeyPem: pem,
          pinnedPublicKey: pinned,
          now: () => new Date(),
          notes: feedNotes(b, whatsNew),
        });
        console.log(`release: signed the desktop updates: ${written.join(", ")}`);
        return 0;
      }
      case "updater-check": {
        // updater-check <dir> <artifacts>: every update artifact in <artifacts> is the file the digest in <dir> was made from
        if (a === undefined || b === undefined) {
          console.error("usage: updater-check <dir> <artifacts>");
          return 2;
        }
        console.log(`release: the desktop update files match their digests: ${checkDesktopArtifacts(a, b).join(", ")}`);
        return 0;
      }
      case "assets": {
        if (a === undefined) {
          console.error("usage: assets <dir>   (writes the release assets from <dir>/feed.json)");
          return 2;
        }
        const entries = JSON.parse(fs.readFileSync(path.join(a, "feed.json"), "utf8")) as FeedEntry[];
        const names = entries.flatMap(assetsFor).map((f) => {
          fs.writeFileSync(path.join(a, f.name), f.content);
          return f.name;
        });
        console.log(`release: wrote ${names.join(", ")}`);
        return 0;
      }
      default:
        console.error(
          "usage: counter | bump | tag | lineage | pack | stage-chrome | stage-bridge | image-has-chrome | pubkey | sign | updater-digest | updater | updater-check | assets | feed-base | publish | rolling | unpublish | smoke | reuse | shots",
        );
        return 2;
    }
  } catch (e) {
    console.error(`release: ${e instanceof Error ? e.message : "failed"}`);
    return 1;
  }
}

/** publish <dir> | rolling <dir> <channel> | unpublish <tag>: GitHub Releases over the REST API (repo from GITHUB_REPOSITORY, token from GH_TOKEN, tag from TAG). */
export async function publishMain(argv: string[]): Promise<number> {
  const [cmd, a, b] = argv;
  const repo = process.env["GITHUB_REPOSITORY"] ?? "",
    token = process.env["GH_TOKEN"] ?? "",
    tag = process.env["TAG"] ?? "";
  if (repo === "" || token === "") {
    console.error("release: GITHUB_REPOSITORY and GH_TOKEN are needed");
    return 2;
  }
  try {
    if (cmd === "publish" && a) {
      const channel = process.env["CHANNEL"] ?? "stable";
      const r = await publishRelease({
        repo,
        token,
        tag,
        dir: a,
        prerelease: channel !== "stable",
        notes: `Release ${tag}. Signed manifests: ${channel}.json and ${channel}.json.sig.`,
      });
      console.log(
        `release: attached ${r.attached.join(", ")} to ${tag}${r.skipped.length ? ` (already there with the right size and checksum, not sent again: ${r.skipped.join(", ")})` : ""}`,
      );
      return 0;
    }
    if (cmd === "rolling" && a && b) {
      const r = await updateRolling({ repo, token, dir: a, channel: b });
      console.log(
        `release: channel-${b} now has ${r.attached.join(", ")}${r.skipped.length ? ` (unchanged, not sent again: ${r.skipped.join(", ")})` : ""}`,
      );
      return 0;
    }
    if (cmd === "unpublish" && a) {
      console.log(
        (await new GithubReleases(repo, token).remove(a))
          ? `release: deleted the release of ${a}`
          : `release: no release of ${a}`,
      );
      return 0;
    }
    console.error("usage: publish <dir> | rolling <dir> <channel> | unpublish <tag>");
    return 2;
  } catch (e) {
    console.error(`release: ${e instanceof Error ? e.message : "failed"}`);
    return 1;
  }
}

/** reuse <sha>: names a finished whole-suite main.yml run for exactly <sha>, or says why none qualifies. It exits 0 either way (no run means the release runs the suite itself); it only fails on a usage error. */
export async function reuseMain(argv: string[]): Promise<number> {
  const sha = argv[1] ?? "";
  const repo = process.env["GITHUB_REPOSITORY"] ?? "",
    token = process.env["GH_TOKEN"] ?? "";
  if (!/^[0-9a-f]{40}$/.test(sha) || repo === "" || token === "") {
    console.error("usage: reuse <40-hex sha>   (env: GITHUB_REPOSITORY, GH_TOKEN)");
    return 2;
  }
  const out = (k: string, v: string) => {
    const f = process.env["GITHUB_OUTPUT"];
    if (f) fs.appendFileSync(f, `${k}=${v}\n`);
  };
  const summary = (t: string) => {
    const f = process.env["GITHUB_STEP_SUMMARY"];
    if (f) fs.appendFileSync(f, `${t}\n`);
  };
  const none = (why: string[]) => {
    const line = `Tests: no reusable whole-suite run, so this release ran the whole suite itself (${why.join(" | ")})`;
    console.log(line);
    summary(line);
    out("run", "");
    out("tests", line.replace(/\n/g, " "));
    return 0;
  };
  try {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
    const found = await findReusable({ repo, sha, shards: wholeSuiteShards(root), token });
    for (const r of found.refused) console.log(`reuse: ${r}`);
    if (!found.found) return none(found.refused);
    console.log(found.found.line);
    summary(found.found.line);
    out("run", String(found.found.run.id));
    out("url", found.found.run.html_url);
    out("tests", found.found.line);
    return 0;
  } catch (e) {
    return none([e instanceof Error ? e.message : "lookup failed"]);
  }
}

/** shots <sha>: the browser walks must have run green on this commit (or on a commit with the same files). Unlike `reuse` it fails the job when there is no such run: a release is not cut on red or unread walks. A beta (VERSION) does not wait for them. */
export async function shotsMain(argv: string[]): Promise<number> {
  const sha = argv[1] ?? "";
  const repo = process.env["GITHUB_REPOSITORY"] ?? "",
    token = process.env["GH_TOKEN"] ?? "";
  if (!/^[0-9a-f]{40}$/.test(sha) || repo === "" || token === "") {
    console.error("usage: shots <40-hex sha>   (env: GITHUB_REPOSITORY, GH_TOKEN, VERSION, optional DRYRUN=true)");
    return 2;
  }
  const out = (k: string, v: string) => {
    const f = process.env["GITHUB_OUTPUT"];
    if (f) fs.appendFileSync(f, `${k}=${v}\n`);
  };
  const summary = (t: string) => {
    const f = process.env["GITHUB_STEP_SUMMARY"];
    if (f) fs.appendFileSync(f, `${t}\n`);
  };
  if (!walksHold(process.env["VERSION"])) {
    const line = `Browser walks: not waited for, this is a beta. Their runs: https://github.com/${repo}/actions/workflows/shots.yml`;
    console.log(line);
    summary(line);
    out("run", "");
    out("tests", line);
    return 0;
  }
  const dry = process.env["DRYRUN"] === "true";
  const stop = (why: string[]) => {
    const line = `Browser walks: no green shots run for ${sha.slice(0, 10)} (${why.join(" | ")})`;
    console.log(line);
    summary(line);
    out("run", "");
    out("tests", line.replace(/\n/g, " "));
    if (dry) {
      console.log("practice run: continuing without the browser walks");
      return 0;
    }
    console.error(
      "release: the browser walks have not run green on this commit. Run them: gh workflow run shots.yml --repo " +
        repo +
        " --ref main (or push the commit's branch), read the run to the end, fix what is red, then tag again.",
    );
    return 1;
  };
  try {
    const found = await findShotsRun({ repo, sha, token });
    for (const r of found.refused) console.log(`shots: ${r}`);
    if (!found.found) return stop(found.refused);
    console.log(found.found.line);
    summary(found.found.line);
    out("run", String(found.found.run.id));
    out("tests", found.found.line);
    return 0;
  } catch (e) {
    return stop([e instanceof Error ? e.message : "lookup failed"]);
  }
}

/** smoke <base> <stable|beta|nightly> <public-key-hex> <version>: asynchronous, so it is not a case of main(). */
export async function smokeMain(argv: string[]): Promise<number> {
  const [, base, channel, key, version] = argv;
  if (!base || !channel || !key || !version || !(UPDATE_CHANNELS as readonly string[]).includes(channel)) {
    console.error("usage: smoke <base> <stable|beta|nightly> <public-key-hex> <version>");
    return 2;
  }
  try {
    const r = await smokeRelease({ base, channel: channel as UpdateChannel, publicKeyHex: key, version });
    for (const s of r.steps) console.log(`${s.ok ? "ok  " : "FAIL"} ${s.step}${s.detail ? ` (${s.detail})` : ""}`);
    return r.ok ? 0 : 1;
  } catch (e) {
    console.error(`release: ${e instanceof Error ? e.message : "smoke failed"}`);
    return 1;
  }
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  if (args[0] === "smoke") void smokeMain(args).then((code) => process.exit(code));
  else if (args[0] === "reuse") void reuseMain(args).then((code) => process.exit(code));
  else if (args[0] === "shots") void shotsMain(args).then((code) => process.exit(code));
  else if (args[0] === "publish" || args[0] === "rolling" || args[0] === "unpublish")
    void publishMain(args).then((code) => process.exit(code));
  else process.exit(main(args));
}
