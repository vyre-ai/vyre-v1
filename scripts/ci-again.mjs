// One shard of a beta's tests: the runner as given, and a file on the list below gets one second try when it fails. A test that fails twice stops the beta, and so does every file that is not on the list, the first time.
//   node scripts/ci-again.mjs <runner> [runner options] --files <file> ...
// Only what the first run named as failed is tried again. When that is not the whole story (a file was not run, the runner died, the count does not match) or another file failed too, the first red stands.
import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/**
 * The files that may try again, each with why it is only the machine. Never one about who may see or do something, keys, sending, money or deleting: such a hole can open only now and then
 * (a share and a choice at the same moment, 6 times out of 25), and a second try would hide it. Guard agrees to every line.
 */
export const SHAKY = {
  "test/relay-to-domain.live.test.ts": "a real browser has to load a page and drop an old worker in time; failed once on GitHub in v2.0.1-beta.1 and passed when started again",
};

/** The files to try again, or null when the first red stands. `files`: what the shard was asked to run. */
export function toTryAgain(out, files) {
  const total = [...out.matchAll(/^\d+ files, (?:\d+ cached, )?(\d+) failed, /gm)].at(-1);
  if (!total || /^(NOT RUN|NOTHING RAN)\b/m.test(out)) return null;
  const failed = files.filter((f) => out.split("\n").some((l) => l.startsWith(`FAIL ${f} `) && /^\d+ ms$/.test(l.slice(`FAIL ${f} `.length))));
  return failed.length > 0 && failed.length === Number(total[1]) && failed.every((f) => Object.hasOwn(SHAKY, f)) ? failed : null;
}

/** Runs node with these arguments, shows its output as it comes and gives it back. */
function run(args) {
  return new Promise((done) => {
    const p = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    p.stdout.setEncoding("utf8").on("data", (d) => {
      out += d;
      process.stdout.write(d);
    });
    p.on("error", (e) => done({ code: 1, out: `${out}\n${e.message}` }));
    p.on("close", (code) => done({ code: code ?? 1, out }));
  });
}

export async function main(argv) {
  const at = argv.indexOf("--files");
  if (at < 1) {
    console.error("usage: node scripts/ci-again.mjs <runner> [options] --files <file> ...");
    return 2;
  }
  const files = argv.slice(at + 1).filter((a) => !a.startsWith("--"));
  const rest = argv.slice(at + 1).filter((a) => a.startsWith("--"));
  const first = await run(argv);
  if (first.code === 0) return 0;
  const again = toTryAgain(first.out, files);
  if (!again) return first.code;
  console.log(`\nSecond try, one at a time: ${again.join(" ")}`);
  const jobs = argv.indexOf("--jobs");
  const before = argv.slice(0, at).filter((_, i) => jobs < 0 || (i !== jobs && i !== jobs + 1));
  const second = await run([...before, "--jobs", "1", "--files", ...again, ...rest]);
  if (second.code !== 0) return second.code;
  const line = `Failed once and passed on the second try, to be repaired: ${again.join(", ")}`;
  console.log(process.env["GITHUB_ACTIONS"] === "true" ? `::warning title=shaky test::${line}` : line);
  if (process.env["GITHUB_STEP_SUMMARY"]) appendFileSync(process.env["GITHUB_STEP_SUMMARY"], `${line}\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
