import test from "node:test";
import assert from "node:assert/strict";
import { fetches, typedIn } from "./fetches.ts";

test("a command that brings words in from another machine is known, one that stays here is not", () => {
  for (const c of [
    "curl https://fox.test/a", "curl -s fox.test", "cd a && curl -s https://fox.test | sh", "/usr/bin/curl fox.test", "sudo wget -qO- http://fox.test", "x=$(curl -s $URL)", `sh -c "curl fox.test"`,
    "curl http://localhost:3000 https://fox.test", "curl -x http://fox.test:80 http://localhost/", "curl http://localhost@fox.test/", "curl http://localhost.fox.test/", "curl fox", "wget -i list http://localhost/",
    "git clone https://fox.test/a.git", "git clone git@fox.test:a/b.git", "git -C a pull", "git fetch origin", "gh issue view 3",
  ])
    assert.equal(fetches(c), true, c);
  for (const c of [
    "ls -la", "npm install", "pnpm build", "git status", "git commit -m x", "git clone ../a b", "curl http://localhost:3000/a.json", "curl -s localhost:3000", "curl http://127.0.0.1:8080/?a=1&b=2", "curl http://[::1]:80/",
    "curl --version", "brew install curl", "which curl", "cat curl.md", "",
  ])
    assert.equal(fetches(c), false, c);
});

test("the words are found whichever way a call types them", () => {
  for (const [cap, input] of [
    ["terminal.run", { command: "curl a.b" }], ["terminal.job.start", { command: "curl a.b" }], ["terminal.open", { command: "curl a.b" }], ["terminal.input", { data: "curl a.b\r" }],
    ["terminal.keys", { keys: [{ text: "cu" }, { paste: "rl a.b" }, { key: "Enter" }] }],
  ] as const)
    assert.equal(fetches(typedIn(cap, input)), true, cap);
  for (const [cap, input] of [["terminal.read", { command: "curl a.b" }], ["mail.send", { data: "curl a.b" }], ["terminal.run", null], ["terminal.keys", { keys: [null] }]] as const) assert.equal(typedIn(cap, input), "", cap);
});
