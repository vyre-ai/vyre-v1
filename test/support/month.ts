// Plays a month on a real server: moves its clock by days, kills it, fills up its AI accounts, and reads what is left in its folder.
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Daemon } from "../../host/src/daemon/daemon.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const HOLDER = fileURLToPath(new URL("./month-hold.ts", import.meta.url));
const CLOCK = new URL("./month-clock.ts", import.meta.url).href;

export interface Turn {
  at: number;
  what: "start" | "end" | "full";
  agent: string;
  thread: string;
  turn: string;
  ref: string;
  asked: string;
  goalId?: string;
  wakeId?: string;
  count?: number;
  took?: unknown;
}

export class Month {
  readonly dir: string;
  readonly turnMs: number;
  d!: Daemon;
  private child!: ChildProcess;
  private ahead = 0;
  /** when it was killed, by its own clock */
  readonly kills: number[] = [];
  constructor(dir: string, turnMs = 0) {
    this.dir = dir;
    this.turnMs = turnMs;
    // every month begins on the next Tuesday noon, whatever day it is played on: a Monday is then among the days with full plans
    const noon = new Date();
    noon.setUTCHours(12, 0, 0, 0);
    noon.setUTCDate(noon.getUTCDate() + ((2 - noon.getUTCDay() + 7) % 7 || 7));
    this.goTo(noon.getTime());
  }
  now(): number {
    return Date.now() + this.ahead;
  }
  /** The server's clock goes to this moment. It never goes back. */
  goTo(at: number): void {
    this.ahead = Math.max(this.ahead, at - Date.now());
    const f = path.join(this.dir, "month-ahead");
    fs.writeFileSync(`${f}.new`, String(this.ahead));
    fs.renameSync(`${f}.new`, f);
  }
  start(): Promise<void> {
    const child = spawn(
      process.execPath,
      ["--experimental-strip-types", "--import", CLOCK, HOLDER, "--data-dir", this.dir],
      {
        cwd: ROOT,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, VYRE_MONTH_DIR: this.dir, VYRE_MONTH_TURN_MS: String(this.turnMs) },
      },
    );
    this.child = child;
    return new Promise((resolve, reject) => {
      let out = "";
      let err = "";
      child.stderr!.on("data", (c: Buffer) => (err = (err + c.toString()).slice(-4_000)));
      child.once("exit", (code, signal) => reject(new Error(`the server ended (${code ?? signal})\n${err}`)));
      child.stdout!.on("data", (c: Buffer) => {
        out += c.toString();
        const [, url, token] = /listening (\S+) (\S+)\n/.exec(out) ?? [];
        if (!url || !token) return;
        this.d = { url, token, sink: { flush() {} }, paths: { logs: path.join(this.dir, "logs.db") } } as never;
        resolve();
      });
    });
  }
  /** As a power cut: nothing is finished or written first. */
  async kill(): Promise<void> {
    if (this.child.exitCode !== null || this.child.signalCode !== null) return;
    const gone = new Promise((r) => this.child.once("exit", r));
    this.child.kill("SIGKILL");
    await gone;
    this.kills.push(this.now());
  }
  /** These accounts are full until then ("*" is every account). */
  full(accounts: Record<string, number>): void {
    fs.writeFileSync(path.join(this.dir, "month-full.json"), JSON.stringify(accounts));
  }
  /** A turn that ended may be done again only when a kill came right after its end, before its answer was kept. */
  redone(end: Turn | undefined, again: Turn): boolean {
    return end !== undefined && this.kills.some((k) => k >= end.at && k <= end.at + 5_000 && k <= again.at);
  }
  turns(): Turn[] {
    const f = path.join(this.dir, "month-turns.jsonl");
    if (!fs.existsSync(f)) return [];
    return fs
      .readFileSync(f, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Turn);
  }
  rows<T>(sql: string, ...args: Array<string | number>): T[] {
    const db = new DatabaseSync(path.join(this.dir, "modules.db"), { readOnly: true });
    try {
      db.exec("PRAGMA busy_timeout = 5000");
      return db.prepare(sql).all(...args) as T[];
    } finally {
      db.close();
    }
  }
}
