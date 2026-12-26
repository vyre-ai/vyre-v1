// Which programs in the computer's own list count as a server an earlier app left behind.
import test from "node:test";
import assert from "node:assert/strict";
import { leftBehind } from "../host/src/daemon/app-server.ts";

const DIR = "/Users/a/Library/Application Support/ai.vyre.desktop/vyred";
const PROGRAM = "/Applications/Vyre.app/Contents/MacOS/vyred";
const ENTRY = "/Applications/Vyre.app/Contents/Resources/runtime/host/src/daemon/main.ts";
const line = (role: string): string =>
  `${PROGRAM} ${ENTRY} --role ${role} --data-dir ${DIR} --host 127.0.0.1 --port 0`;
const found = (command: string, name = "vyred"): number[] => leftBehind(` 4242     1 ${name.padEnd(16)} ${command}`, DIR, 7);

test("a server the app started is found, each way the app starts one", () => {
  assert.deepEqual(found(line("device")), [4242]);
  assert.deepEqual(found(`${line("space,device")} --space-kind personal --space-name Personal --peers`), [4242]);
  for (const place of ["/Users/a/My Apps/", "/Users/a/Old - Apps/", "/Users/a/Apps -old/"])
    assert.deepEqual(found(line("device").replaceAll("/Applications/", place)), [4242], place);
});

test("the name the system keeps for the program decides: Node's own names count, another program's does not, whatever its words are", () => {
  // Node calls itself "node" on a Mac when started through a link, and "MainThread" on Linux
  for (const name of ["vyred", "node", "MainThread"]) assert.deepEqual(found(line("device"), name), [4242], name);
  for (const name of ["sh", "bash", "zsh", "env", "vyred-watch", "Google Chrome He"]) assert.deepEqual(found(line("device"), name), [], name);
});

test("a program that only mentions the start line is not a server", () => {
  for (const command of [
    `/bin/sh -c sleep 300; : ${line("device")}`,
    `/bin/zsh -c ${line("device")}`,
    `/bin/bash -lc cd /tmp && ${line("device")} & wait`,
    `sh -c ${line("device")}`,
    `grep ${line("device")}`,
    `/usr/bin/grep -r ${line("device")}`,
    `/bin/echo ${line("device")}`,
    `/usr/bin/python3 /tmp/watch.py ${line("device")}`,
    `/bin/sh /tmp/keep.sh ${line("device")}`,
    `/bin/sleep 30 ; ${line("device")}`,
    `/bin/sh -c '${line("device")}'`,
    `/bin/sh -c sleep 40; : '${line("device")}'`,
    `/bin/sh -c sleep 40; : "${line("device")}"`,
    `/usr/bin/env A=${line("device")}`,
    line("device").replace(PROGRAM, "/usr/local/bin/node"),
  ])
    assert.deepEqual(found(command), [], command);
});
