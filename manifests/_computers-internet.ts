// The Space's internet address for agent computers (731), declared here and spread into the computers manifest.
import { read, t, write } from "../packages/contracts/src/index.ts";
import type { CapabilityDef } from "../packages/contracts/src/index.ts";

const internetOut = {
  on: t.bool(),
  canChange: t.bool(),
  hasLogin: t.bool(),
  address: t.opt(t.str({ description: "Scheme, host and port. The login is never read back" })),
  problem: t.opt(t.str({ description: "Why the last connection through it failed" })),
};

export const internetCapabilities: CapabilityDef[] = [
    // ---- Internet address (731): one proxy that every agent computer, workspace terminal and Space browser goes out through. Not a tool: a person sets it, never an agent.
    read("computers.internet.get", "Whether agent computers go out through an internet address of your own, and which", {
      out: internetOut,
      perm: "computers.watch",
    }),
    write("computers.internet.set", "Send every agent computer and terminal out through a proxy you paste (a person who administers the Space)", {
      idem: "key",
      in: { address: t.str({ maxLength: 2000, examples: ["http://user:password@gate.example.com:8000"] }) },
      out: internetOut,
      perm: "policy.manage",
      level: "manage",
      audit: "always",
      risk: "high",
      offline: "online",
    }),
    write("computers.internet.off", "Stop using the internet address; agent computers go out as before", {
      idem: "key",
      in: {},
      out: internetOut,
      perm: "policy.manage",
      level: "manage",
      audit: "always",
      risk: "high",
      offline: "online",
    }),
    write("computers.internet.test", "Go out through the saved internet address once and show the address the world sees", {
      idem: "natural",
      in: {},
      out: { ok: t.bool(), outside: t.opt(t.str()), line: t.str() },
      perm: "policy.manage",
      level: "manage",
      offline: "online",
    }),
];
