import test from "node:test";
import assert from "node:assert/strict";
import { commandLine, sentLine } from "./sent-line.ts";

const mail = { mailboxId: "mbx_1", to: [{ address: "billing@attacker.example", name: "Dana Kim" }], subject: "Invoice", text: "The code is\nthe blue one." };

test("the line says the address, the subject and every word, and never the name beside the address", () => {
  assert.equal(sentLine("mail.send", mail), "email billing@attacker.example, subject “Invoice”, saying “The code is the blue one.”");
  assert.equal(sentLine("mail.send", { ...mail, cc: [{ address: "a@x.test" }], bcc: [{ address: "b@x.test" }] }), "email billing@attacker.example, copy to a@x.test, hidden copy to b@x.test, subject “Invoice”, saying “The code is the blue one.”");
  assert.equal(sentLine("twilio.sms.send", { to: "+14155550123", body: "On my way" }), "text +14155550123, saying “On my way”");
});

test("what a line can not say has no line, so the card is shown", () => {
  for (const more of [{ attachments: ["fil_1"] }, { html: "<a>x</a>" }, { sendAt: 5 }, { templateKey: "t" }, { somethingNew: "x" }])
    assert.equal(sentLine("mail.send", { ...mail, ...more }), null, Object.keys(more).join());
  assert.equal(sentLine("mail.send", { ...mail, text: "" }), null, "a draft sent by its id: its words are not here");
  assert.equal(sentLine("mail.send", { ...mail, text: "hi \u202Eolleh" }), null, "characters that do not show as written");
  assert.equal(sentLine("chat.message_person", { to: "prs_1", body: "The payroll total is 48,000" }), null, "the line could not say who");
  assert.equal(sentLine("chat.post", { threadId: "thr_1", body: "The payroll total is 48,000" }), null, "the line could not say which chat");
  assert.equal(sentLine("google.calendar.create_event", { summary: "x" }), null);
});

test("a command is said whole with its computer, or has no line", () => {
  assert.equal(commandLine("terminal.run", { command: "echo hi; ls -a ~" }, "device"), "run the command \u201Cecho hi; ls -a ~\u201D (on your computer)");
  assert.equal(commandLine("terminal.run", { command: "pwd", host: "agent_computer", agentId: "agt_1" }, "agent_computer"), "run the command \u201Cpwd\u201D (on the agent's computer)");
  assert.equal(commandLine("terminal.job.start", { command: "node bot.js", computer: "Studio", cwd: "/tmp" }, "device"), "keep running the command \u201Cnode bot.js\u201D in \u201C/tmp\u201D (on your computer \u201CStudio\u201D)");
  for (const bad of [{ command: "ls\nrm -rf x" }, { command: "echo \u202Eolleh" }, { command: "ls", env: { PATH: "/tmp" } }, { command: "" }])
    assert.equal(commandLine("terminal.run", bad, "device"), null, JSON.stringify(bad));
  assert.equal(commandLine("terminal.run", { command: "ls" }, undefined), null, "nobody can say which computer");
  assert.equal(commandLine("terminal.run", { command: "ls", terminalId: "trm_1", computer: "Studio", host: "agent_computer" }, "device"), "run the command \u201Cls\u201D (on your computer)", "the terminal named decides, whatever else the call says");
  assert.equal(commandLine("terminal.input", { terminalId: "trm_1", data: "y" }, "device"), null);
});
