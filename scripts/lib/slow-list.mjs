// Slow by rule, not by list: a test that boots a daemon (and several modules) is over the 30 s fast cap when many shards share a host. Rather than list the files one by one in test/slow.json (and
// grow its cap with every new one), a rule makes a file slow with the golden cap. The sharder and both runners add these entries to the list.
//   by path     golden/steps/*.test.*, any *.live.test., any *.booted.test.* and any *.heavy.test.* (a heavy file that skips without Docker costs nothing here; one that does not, like host/tests/daemon.damaged-cycle.heavy.test.ts, which starts the real server six times, ran in a 30 s fast shard and was cut off at 32 s)
//   by content  a test that calls the daemon boot helpers (startDaemon, startSeeded, bootDaemon, bootFlowSpace, bootSmall, bootPerf, bootPrototype)
export const SLOW_PATTERNS = [
  /^golden\/steps\/[^/]+\.test\.[cm]?[jt]sx?$/,
  /\.live\.test\.[cm]?[jt]sx?$/,
  /\.booted\.test\.[cm]?[jt]sx?$/,
  /\.heavy\.test\.[cm]?[jt]sx?$/,
];
export const BOOT_HELPERS = /\b(?:startDaemon|startSeeded|bootDaemon|bootFlowSpace|bootSmall|bootPerf|bootPrototype)\b/;
export const PATTERN_CAP_SEC = 120;
// These passed on the build box but took two minutes or more there (22 to 24 Dec 2026), so the 120 s cap could stop them on GitHub for being slow, not for a fault. Only they get more.
export const LONG_CAP_SEC = 300;
export const LONG = new Set([
  "host/tests/artifact-adopt.live.test.ts",
  "host/tests/automations.ai.live.test.ts",
  "host/tests/automations.exec.live.test.ts",
  "host/tests/trust.forwarded.live.test.ts",
  "modules/access/tests/share.incremental.test.ts",
  "modules/access/tests/share.masks.test.ts",
  "modules/access/tests/sync.incremental.test.ts",
  "test/agent-cleans-up.live.test.ts",
  "test/agent-dm.team.live.test.ts",
  "test/agent-first-save.cli.live.test.ts",
  "test/agent-handed-on.killed.live.test.ts",
  // 81 s alone on the build box, stopped at 120 s there twice while the box was busy (27 Dec 2026)
  "test/agent-tool-limits.live.test.ts",
  "test/artifact-host.own-address.live.test.ts",
  "test/bigspace.live.test.ts",
  "test/channel-to-project.between.live.test.ts",
  "test/channel-to-project.killed.live.test.ts",
  "test/channel-to-project.live.test.ts",
  "test/channel-to-project.maker-gone.live.test.ts",
  "test/chat-brain.bench.no-context.live.test.ts",
  "test/chat-brain.live.test.ts",
  "test/chat-brain.sessions.live.test.ts",
  "test/chat.agents-together.live.test.ts",
  // every check passed and it was stopped at 122 s on the busy build box (2 Jan 2027)
  "test/reviewer-call.live.test.ts",
  // waits 80 s for a routine to start by its time; 88 to 106 s on a good machine, stopped at 120 s on GitHub (26 Dec 2026)
  "test/clock.step0.outside-routine.live.test.ts",
  "test/connect.services.safe.live.test.ts",
  "test/connector.export.live.test.ts",
  "test/handoffs-thousand.killed.live.test.ts",
  "test/mail.personal.journey2.live.test.ts",
  // fill a large company (about 100 s), then run a red go again up to three times: killed at 240 s on the build box (28 Dec 2026 to 1 Jan 2027) before it could say what froze
  "test/loop.guard.live.test.ts",
  "test/loop.guard.server.live.test.ts",
  "test/message-kept.killed.live.test.ts",
  "test/month-leaver-crash.live.test.ts",
  "test/month-leaver.live.test.ts",
  "test/month.live.test.ts",
  "test/mounts.drive.restart2.live.test.ts",
  "test/mounts.drive.rules.live.test.ts",
  "test/mounts.drive.safety.live.test.ts",
  "test/own-work.live.test.ts",
  "test/paid-key-others.person.live.test.ts",
  "test/person-leaves.automations.live.test.ts",
  "test/person-leaves.killed-late.live.test.ts",
  "test/person-only-takeover.live.test.ts",
  "test/project-closed-maker-removed.live.test.ts",
  "test/schema.trash-purge.live.test.ts",
  "test/search.scrub-removed-fields.live.test.ts",
  // 85 s on the build box, stopped at 120 s there when the box was twice as busy as it has cores (27 Dec 2026)
  "test/shared-open.team.live.test.ts",
  "test/spend-answer-gone.live.test.ts",
  // two whole set-ups in real containers (with a team and without): 59 to 115 s on the build box, stopped at 120 s there (31 Dec 2026)
  "test/terminal.workspace.live.test.ts",
]);

/** What a file is told in VYRE_TEST_CAP_TIMES, so a test with a limit of its own (month.live) stretches it as well. @param {number} capMs */
export const capTimesFor = (capMs) => String(Math.max(1, capMs / (PATTERN_CAP_SEC * 1000)));

const isTest = (f) => /\.test\.[cm]?[jt]sx?$/.test(f);

/**
 * The slow list plus an entry for each of `files` that matches a slow rule and is not already listed.
 * @param {string[]} files @param {{ file: string }[]} slow @param {(file: string) => string} [read] file text, for the by-content rule; without it only the path rules apply
 */
export function withPatternSlow(files, slow, read) {
  const listed = new Set(slow.map((s) => s.file));
  const booted = (f) => {
    if (!read || !isTest(f)) return false;
    try {
      return BOOT_HELPERS.test(read(f));
    } catch {
      return false;
    }
  };
  const extra = [...new Set(files)]
    .filter((f) => !listed.has(f) && (SLOW_PATTERNS.some((re) => re.test(f)) || booted(f)))
    .map((file) => ({
      file,
      capSec: PATTERN_CAP_SEC,
      owner: "L11",
      reason: "boots a daemon (slow by rule, scripts/lib/slow-list.mjs)",
    }));
  const all = extra.length ? [...slow, ...extra] : slow;
  return all.some((e) => LONG.has(e.file))
    ? all.map((e) => (LONG.has(e.file) ? { ...e, capSec: LONG_CAP_SEC } : e))
    : all;
}
