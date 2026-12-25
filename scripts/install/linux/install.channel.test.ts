// Which releases a server follows. `vyre-server update --channel C` is the person choosing; the nightly timer runs `update --yes` with no channel and follows what was saved.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), "vyre-server");
const RELEASES = "https://github.com/vyre-ai/vyre-v1/releases";
const BETA_FEED = `${RELEASES}/download/channel-beta/`;
const STABLE_FEED = `${RELEASES}/latest/download/`;

// The server runs `running`; the stable feed offers 2.0.0 and the beta feed 2.0.1-beta.2. Downloading, locking and installing are stood in for: what was installed is written to a file.
function server(running: string, channel: string, feed: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-channel-"));
  const put = (name: string, text: string): void => fs.writeFileSync(path.join(dir, name), `${text}\n`);
  const get = (name: string): string =>
    fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name), "utf8").trim() : "";
  put("channel", channel);
  put("update-url", feed);
  // `broken` stands in for what can go wrong: stubs that replace the good ones, and the exit code expected
  const update = (args: string, broken: { stubs?: string; exit?: number } = {}): string => {
    const stubs = [
      "ensure_metadata_block() { :; }",
      "lock_update_operation() { :; }",
      `cur_version() { printf %s ${running}; }`,
      `fetch_release() { printf "%s %s\\n" "$CHANNEL" "$UPDATE_URL" > "$DIR/read"; case "$CHANNEL" in stable) REL_VERSION=2.0.0 ;; *) REL_VERSION=2.0.1-beta.2 ;; esac; }`,
      `unpack_release() { mkdir -p "$DIR/releases/$REL_VERSION"; echo VYRE_IMAGE=x > "$DIR/releases/$REL_VERSION/images.lock"; }`,
      "update_delegate() { return 1; }",
      `update_apply() { printf "%s\\n" "$REL_VERSION" > "$DIR/installed"; }`,
      broken.stubs ?? "",
    ].join("\n");
    const r = spawnSync("sh", ["-c", `. "${SERVER}"\n${stubs}\ncmd_update ${args}`], {
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "", VYRE_SOURCE_ONLY: "1", VYRE_TEST_MODE: "1", VYRE_DIR: dir },
    });
    assert.equal(r.status, broken.exit ?? 0, r.stderr);
    return r.stdout + r.stderr;
  };
  return { update, get };
}

test("switching back to stable is kept even when stable has nothing newer, so the nightly update stops taking betas", () => {
  const s = server("2.0.1-beta.1", "beta", BETA_FEED);
  const said = s.update("--yes --channel stable");
  assert.equal(s.get("read"), `stable ${STABLE_FEED}`, "stable is read from the stable feed, not the saved beta one");
  assert.equal(s.get("channel"), "stable");
  assert.equal(s.get("update-url"), STABLE_FEED);
  assert.match(said, /now follows the stable channel/);
  s.update("--yes");
  assert.equal(s.get("installed"), "", "the nightly run installed no beta");
});

test("a look or a dry run does not change the saved channel", () => {
  for (const flag of ["--check", "--dry-run"]) {
    const s = server("2.0.1-beta.1", "beta", BETA_FEED);
    s.update(`${flag} --channel stable`);
    assert.equal(s.get("channel"), "beta", flag);
  }
});

test("a feed of the server owner own is kept when the channel is changed", () => {
  const s = server("2.0.1-beta.1", "beta", "https://mirror.example/feed/");
  s.update("--yes --channel stable");
  assert.equal(s.get("read"), "stable https://mirror.example/feed/");
});

test("switching to beta reads the beta feed", () => {
  const s = server("2.0.0", "stable", STABLE_FEED);
  s.update("--yes --channel beta");
  assert.equal(s.get("read"), `beta ${BETA_FEED}`);
  assert.equal(s.get("installed"), "2.0.1-beta.2");
});

test("stable stays chosen when the newer stable version does not start here and the server goes back to its beta", () => {
  const s = server("1.9.0-beta.1", "beta", BETA_FEED);
  s.update("--yes --channel stable", { stubs: "update_apply() { exit 4; }", exit: 4 });
  assert.equal(s.get("channel"), "stable");
  assert.equal(s.get("update-url"), STABLE_FEED);
});

test("stable stays chosen when the download place can not be reached", () => {
  const s = server("2.0.1-beta.1", "beta", BETA_FEED);
  const said = s.update("--yes --channel stable", { stubs: "fetch_release() { die nonet; }", exit: 1 });
  assert.match(said, /now follows the stable channel/);
  assert.equal(s.get("channel"), "stable");
  assert.equal(s.get("update-url"), STABLE_FEED);
});

test("a choice that can not be saved is said plainly, and nothing is installed", () => {
  const s = server("1.9.0", "beta", BETA_FEED);
  const said = s.update("--yes --channel stable", { stubs: "put_line() { return 1; }", exit: 1 });
  assert.match(said, /still follows the beta channel/);
  assert.equal(s.get("installed"), "");
});

test("a mistyped address is not saved, so the plain command still goes back to stable", () => {
  const s = server("2.0.1-beta.1", "beta", BETA_FEED);
  const said = s.update("--yes --channel stable --feed-base https://typo.example/x/", {
    stubs: "fetch_release() { die nonet; }",
    exit: 1,
  });
  assert.match(said, /keeps following the beta channel/);
  assert.equal(s.get("update-url"), BETA_FEED);
  s.update("--yes --channel stable");
  assert.equal(s.get("channel"), "stable");
  assert.equal(s.get("update-url"), STABLE_FEED);
});

test("an address given by hand is saved once a release was read from it", () => {
  const s = server("2.0.1-beta.1", "beta", BETA_FEED);
  s.update("--yes --channel stable --feed-base https://mirror.example/feed/");
  assert.equal(s.get("channel"), "stable");
  assert.equal(s.get("update-url"), "https://mirror.example/feed/");
});

test("when the address can not be saved the channel is not changed either", () => {
  const s = server("2.0.1-beta.1", "beta", BETA_FEED);
  s.update("--yes --channel stable", {
    stubs: 'put_line() { case "$1" in */update-url) return 1 ;; esac; printf "%s\\n" "$2" > "$1"; }',
    exit: 1,
  });
  assert.equal(s.get("channel"), "beta");
});

test("beta stays chosen when there is nothing newer, and nothing is saved when nobody named a channel", () => {
  const s = server("2.0.1-beta.2", "stable", STABLE_FEED);
  s.update("--yes --channel beta");
  assert.equal(s.get("channel"), "beta");
  assert.doesNotMatch(s.update("--yes"), /now follows/);
});
