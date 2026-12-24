// yes-run: a command a person said yes to. It is not typed into a terminal: the agent works in those, and what it set up there (a tmux hook, a start-up file, a function) could run instead of what the card
// showed. It is one process of its own: an empty environment, no start-up file, no home folder to read settings from, the system's own programs first. The command is in its arguments, which nobody can change
// once it runs. The values come on standard input and only the names listed in the script are taken, so nothing written into that pipe can add to what runs.
import { randomHex } from "../../kernel/src/log/hash.ts";

export interface YesRun {
  command: string;
  /** Where the card said it runs; absent: the home folder. */
  cwd?: string;
  env: Readonly<Record<string, string>>;
  /** Vyre's own lines that prepare the command (the key proxy's files). Never a value. */
  setup?: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

type Exec = (argv: readonly string[], o?: { stdin?: string; timeoutMs?: number; tail?: number }) => Promise<{ code: number; stdout: string; stderr: string }>;

/** What a long command printed is kept from its end, this much: more than a caller is ever handed. */
const KEEP_BYTES = 4 * 1024 * 1024;
/** A name is written into the script, so only a plain one may be: anything else would be read as part of it. */
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

const PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";
const quote = (s: string): string => `'${s.replaceAll("'", "'\\''")}'`;

/** The script of one approved command. `marker` is its first line, so that a stop finds this process and no other. */
function script(r: YesRun, marker: string, home: string | undefined): string {
  const names = Object.keys(r.env);
  // the loop's own variables carry the run's marker, so that no setting a caller names can be one of them
  const k = `${marker.replaceAll("-", "_")}_k`;
  const v = `${marker.replaceAll("-", "_")}_v`;
  const read =
    names.length === 0
      ? ""
      : `while IFS=' ' read -r ${k} ${v}; do case "$${k}" in ${names.join("|")}) ${v}=$(printf %s "$${v}" | base64 -d; echo .); export "$${k}=\${${v}%.}";; esac; done; unset ${k} ${v}`;
  const cwd = r.cwd === undefined || r.cwd === "~" ? "" : r.cwd.replace(/^~\//, "");
  const seconds = Math.max(1, Math.ceil(r.timeoutMs / 1000));
  return [
    `: ${marker}`,
    "umask 007",
    read,
    `cd -- ${home === undefined ? '"$VYRE_HOME"' : quote(home)} || exit 1; unset VYRE_HOME`,
    cwd === "" ? "" : `cd -- ${quote(cwd)} || exit 1`,
    r.setup ?? "",
    // its own process group, so that a stop, the time limit and its end take what it started. A program that puts itself in a session of its own is not ended by them, and keeps the settings it was given. The shell's own job notices go nowhere; the command's words, a syntax error among them, are kept (eval, 2>&1)
    "exec 2>/dev/null",
    "set -m",
    `( eval ${quote(r.command)} ) </dev/null 2>&1 &`,
    "p=$!",
    "stop() { kill -TERM -- -$p 2>/dev/null && sleep 0.2 && kill -KILL -- -$p 2>/dev/null; }",
    // a command that is stopped takes its own timer with it
    "trap '[ -n \"$t\" ] && kill -KILL -- -$t 2>/dev/null; stop; exit 130' TERM",
    `trap 'stop; echo ${marker}-late; exit 124' USR1`,
    `( sleep ${seconds}; kill -USR1 $$ ) >/dev/null 2>&1 &`,
    "t=$!",
    "wait $p; rc=$?",
    "kill -KILL -- -$t 2>/dev/null; stop",
    "exit $rc",
  ]
    .filter((line) => line !== "")
    .join("\n");
}

/** Run it and answer what it printed. `home`: the home folder of the person it runs for, when that is not the one of the user it runs as. */
export async function runApproved(exec: Exec, r: YesRun, home?: string): Promise<{ exitCode: number; output: string; late: boolean }> {
  for (const name of Object.keys(r.env))
    if (!NAME.test(name)) throw new Error(`${name} is not a name an environment variable can have`);
  if (r.signal?.aborted) return { exitCode: 130, output: "", late: false };
  const marker = `vyre-yes-${randomHex(9)}`;
  const values = Object.entries(r.env)
    .map(([k, v]) => `${k} ${Buffer.from(v, "utf8").toString("base64")}\n`)
    .join("");
  const stop = (): void =>
    void exec(["pkill", "-TERM", "-f", `^bash --noprofile --norc -p -c : ${marker}`]).catch(() => undefined); // standard-ok: the command may have ended already
  r.signal?.addEventListener("abort", stop, { once: true });
  try {
    const done = await exec(
      [
        "sh",
        "-c",
        `exec env -i PATH=${PATH} HOME=/nonexistent LANG=C.UTF-8 VYRE_HOME="$HOME" bash --noprofile --norc -p -c "$1"`,
        "sh",
        script(r, marker, home),
      ],
      // the script stops the command at its own limit; the wait here is longer, so that it is the script that says so
      { ...(values === "" ? {} : { stdin: values }), timeoutMs: r.timeoutMs + 10_000, tail: KEEP_BYTES },
    );
    const printed = `${done.stdout}${done.stderr}`;
    const late = done.code === 124 && printed.includes(`${marker}-late`);
    return { exitCode: done.code, output: printed.replace(`${marker}-late\n`, "").replace(/\s+$/u, ""), late };
  } finally {
    r.signal?.removeEventListener("abort", stop);
  }
}
