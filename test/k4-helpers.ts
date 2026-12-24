import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import os from "node:os";
import path from "node:path";
import { createFillAuthorizer } from "../agent/src/drivers/open/fill-authorizer.ts";
import { createFillLauncher } from "../agent/src/drivers/open/fill-launcher.ts";
import type { Lookup, ValueSource } from "../agent/src/vault-use/index.ts";
import { createEgressProxy } from "../sandbox/src/index.ts";
import type { EgressEvent } from "../sandbox/src/index.ts";
import { createEdgeCa } from "../sandbox/src/egress-ca.ts";
import { setKeyUseSink } from "../sandbox/src/egress-ledger.ts";
import type { SecretEdge } from "../sandbox/src/egress-secrets.ts";
import { spawnCli } from "../modules/engine/session.ts";
import { placeCredentialFiles } from "../modules/engine/credential-files.ts";
import { workspaceContainerConfig, reviewWorkspaceConfig } from "../modules/terminal/workspace.ts";
import type { SandboxPlan } from "../modules/engine/sandbox.ts";
import { handlers } from "../modules/terminal/impl.ts";
import { bindHost, bindKit, bindValues, commandsOf, ensure, REAL_KIT } from "../modules/terminal/projections.ts";
import { fakeHost, fakeValues, harness, reset } from "../modules/terminal/fixtures/harness.ts";
import type { Harness } from "../modules/terminal/fixtures/harness.ts";
// @nocache  (starts real processes and a real local server) // standard-ok: one planted value shared by every path
// Law K4 (DESIGN-kernel.md part 0): a model never holds a secret, nor does an agent's process. This plants one made-up, high-entropy value in a test Vault, then uses it by handle down every path
// docs/security/secret-paths.md lists as a path into something an agent runs, and looks for the value in the places a model or an agent can reach:
//   the environment of every process the path starts, every file in the folder that process works in, the body of any request to a model, and every stored log, journal row, event and error.
// A path that does not yet hold is a test with `todo`: it runs, its failure is printed, and it does not fail the suite. When the path is closed its `todo` is removed, so it can never go back.

/** A new value every run, so no scanner or log ever holds it and no test can pass by matching a constant. Hex, base64 and url spellings are checked too. */
// the proxy fills a key only while something records its use
setKeyUseSink(() => undefined);
export const SECRET = `sk-k4-${crypto.randomBytes(24).toString("base64url")}`;
export const spellings = (v: string): string[] => [
  v,
  Buffer.from(v).toString("base64"),
  Buffer.from(v).toString("base64").replace(/=+$/, ""),
  Buffer.from(v).toString("hex"),
  encodeURIComponent(v),
];
export const holds = (text: string): boolean => spellings(SECRET).some((s) => text.includes(s));

export const ITEM = "vit_k4planted";
export const HANDLE = "#K4_Planted.key";
export const TRACE = "b".repeat(32);
export const WHO = { agentId: "agt_k4", asker: "usr_k4", where: "host" as const, traceId: TRACE };

/** The test Vault: one item, with the field a path asks for. It records nothing about the value anywhere but its own closure. */
export const source: ValueSource = {
  async lookup(handle): Promise<Lookup> {
    return handle === HANDLE
      ? { kind: "value", itemId: ITEM, value: SECRET, spaceOnly: false, injectIntoDeployments: false }
      : { kind: "unknown" };
  },
};

/** What a model, an agent or a person reading the stored record could see: everything this test collects is searched at the end. */
export const stored: string[] = [];
export const keep = (x: unknown): void => {
  stored.push(typeof x === "string" ? x : JSON.stringify(x));
};
export const reportMiss = (r: unknown): void => keep(r);

// ---- path 2: an API driver. The value is in the request header the host makes, and nowhere a model reads.
