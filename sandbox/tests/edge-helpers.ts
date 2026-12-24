import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { createEgressProxy } from "../src/index.ts";
import type { EgressEvent } from "../src/index.ts";
import { createEdgeCa } from "../src/egress-ca.ts";
import { setKeyUseSink } from "../src/egress-ledger.ts";
import { createEdgeCaUnguardedForTests } from "../src/egress-ca.ts";
import {
  EdgeError,
  createSecretEdge,
  exactHost,
  leakGuard,
  safeTarget,
  writeEdgeTrust,
} from "../src/egress-secrets.ts";
// Keys at the network edge (egress-secrets.ts, egress-ca.ts): a sandboxed process holds a placeholder; the proxy answers TLS itself for a host that holds a key, puts the value in where the item allows, // standard-ok: one rig shared by every edge test
// and leaves the placeholder everywhere else. Real sockets and real TLS: the client checks the edge's certificate against the edge's authority, the proxy checks the real host's against the system's roots
// (the test adds its own fake world to those roots with tls.setDefaultCACertificates; the proxy has no option of its own for that). Every value here is made up for the run.

// the proxy fills a key only while something records its use
setKeyUseSink(() => undefined);
export const VALUE = `sk-edge-${crypto.randomBytes(24).toString("base64url")}`;
export const OTHER = `sk-other-${crypto.randomBytes(24).toString("base64url")}`;
export const PUBLIC = async (): Promise<string[]> => ["203.0.113.10"];
export const SYSTEM_ROOTS = tls.getCACertificates("default");

export interface Seen {
  host: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}
/** The real world: one TLS server answering for any name with a certificate of `world` (a different authority from the edge's). It records what reached it. `trusted`: the proxy's roots include `world`. */
export async function world(
  o: { trusted?: boolean; certName?: string } = {},
): Promise<{ port: number; seen: Seen[]; ca: string; close(): void }> {
  const ca = createEdgeCa("The real world");
  if (o.trusted !== false) tls.setDefaultCACertificates([...SYSTEM_ROOTS, ca.pem]);
  const seen: Seen[] = [];
  const server = https.createServer(
    { SNICallback: (name, cb) => cb(null, ca.contextFor(o.certName ?? name)) },
    (req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        seen.push({ host: String(req.headers.host), url: String(req.url), headers: req.headers, body });
        const k = String(req.headers["x-api-key"]);
        // answers shaped as the providers give them
        const json = (code: number, doc: unknown): void => {
          res.writeHead(code, { "content-type": "application/json; charset=utf-8" }).end(JSON.stringify(doc));
        };
        if (req.url === "/v2/acts/user~scraper/runs")
          return json(201, {
            data: {
              id: "HG7ML7M8z78YcAPEB",
              actId: "HDSasDasz78YcAPEB",
              status: "SUCCEEDED",
              usageTotalUsd: 0.0123,
              usageUsd: { ACTOR_COMPUTE_UNITS: 0.0123 },
            },
          });
        if (req.url === "/chat/completions")
          return json(200, {
            id: "3c90c3cc-0d44-4b50-8888-8dd25736052a",
            model: "sonar",
            usage: {
              prompt_tokens: 14,
              completion_tokens: 70,
              total_tokens: 84,
              cost: {
                input_tokens_cost: 0.00001,
                output_tokens_cost: 0.00007,
                request_cost: 0.005,
                total_cost: 0.00508,
              },
            },
            choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "ok" } }],
          });
        if (req.url === "/v2/acts/user~scraper/runs?zero")
          return json(201, { data: { id: "r0", status: "READY", usageTotalUsd: 0 } });
        if (req.url === "/v2/actor-runs/HG7ML7M8z78YcAPEB")
          return json(200, { data: { id: "HG7ML7M8z78YcAPEB", status: "SUCCEEDED", usageTotalUsd: 0.0123 } });
        if (req.url === "/v2/actor-runs/HG7ML7M8z78YcAPEB?grown")
          return json(200, { data: { id: "HG7ML7M8z78YcAPEB", status: "SUCCEEDED", usageTotalUsd: 0.02 } });
        if (req.url === "/chat/completions?stream") {
          res.writeHead(200, { "content-type": "text/event-stream" });
          res.write('data: {"id":"s1","choices":[{"delta":{"content":"he"}}]}\n\n');
          setTimeout(() => {
            res.write(
              'data: {"id":"s1","choices":[{"delta":{"content":"llo"}}],"usage":{"cost":{"total_cost":0.0123}}}\n\n',
            );
            res.end("data: [DONE]\n\n");
          }, 15);
          return;
        }
        if (req.url === "/big")
          return json(200, {
            items: "x".repeat(300_000),
            data: { id: "big", status: "SUCCEEDED", usageTotalUsd: 0.5 },
          });
        if (req.url === "/text") {
          res
            .writeHead(200, { "content-type": "text/plain" })
            .end('{"data":{"id":"t","status":"SUCCEEDED","usageTotalUsd":0.25}}');
          return;
        }
        if (req.url === "/leaky")
          return json(200, {
            data: { id: "lk", status: "SUCCEEDED", usageTotalUsd: 0.02 },
            note: String(req.headers["x-api-key"]),
          });
        if (req.url === "/v2/acts/user~scraper/runs?fire")
          return json(201, { data: { id: "fire1", status: "READY", usageTotalUsd: 0.0001 } });
        if (req.url === "/v2/actor-runs/r2")
          return json(200, { data: { id: "r2", status: "RUNNING", usageTotalUsd: 0.01 } });
        if (req.url === "/v2/actor-runs/r2?over")
          return json(200, { data: { id: "r2", status: "TIMED-OUT", usageTotalUsd: 0.03 } });
        if (req.url === "/big-running")
          return json(200, { items: "x".repeat(300_000), data: { id: "bigr", status: "RUNNING", usageTotalUsd: 0.5 } });
        if (req.url === "/answer-without-a-figure") return json(200, { data: { id: "r1", status: "SUCCEEDED" } });
        // reads and a spending call, all answered without a figure (M-4)
        if (req.url?.startsWith("/v2/datasets/") || req.url === "/v2/acts" || req.url?.startsWith("/v2/actor-runs?"))
          return json(200, { data: { id: "rd", status: "SUCCEEDED" } });
        if (req.url === "/v2/acts/user~scraper/runs?nofig")
          return json(201, { data: { id: "ns1", status: "SUCCEEDED" } });
        if (req.url === "/answer-not-ok") return json(402, { data: { usageTotalUsd: 5 } });
        if (req.url === "/echo-header") {
          res.writeHead(200, { "content-type": "text/plain", "x-echo": k }).end("hello");
          return;
        }
        if (req.url?.startsWith("/echo-body/")) {
          const form = req.url.slice("/echo-body/".length);
          const shown =
            form === "hex"
              ? Buffer.from(k).toString("hex").toUpperCase()
              : form === "b64"
                ? Buffer.from(`xx${k}`).toString("base64")
                : form === "html"
                  ? k.replace(/-/g, "&#45;").replace(/&#45;/g, "-")
                  : form === "upper"
                    ? k.toUpperCase()
                    : k;
          res.writeHead(200, { "content-type": "text/plain" });
          res.write(`you sent ${shown.slice(0, 9)}`);
          setTimeout(() => res.end(`${shown.slice(9)} thanks`), 20);
          return;
        }
        if (req.url === "/gzip") {
          res.writeHead(200, { "content-encoding": "gzip" }).end("not really gzip");
          return;
        }
        if (req.url === "/stream") {
          res.writeHead(200, { "content-type": "text/event-stream" });
          res.write("data: one\n\n");
          setTimeout(() => res.end("data: two\n\n"), 20);
          return;
        }
        res.writeHead(200, { "content-type": "text/plain" }).end(`ok ${body.length}`);
      });
    },
  );
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { port: (server.address() as net.AddressInfo).port, seen, ca: ca.pem, close: () => server.close() };
}

export function tunnel(proxyPort: number, target: string): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const s = net.connect(proxyPort, "127.0.0.1");
    let got = "";
    s.on("error", reject);
    s.on("connect", () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    const onData = (d: Buffer): void => {
      got += d.toString("latin1");
      if (!got.includes("\r\n\r\n")) return;
      s.off("data", onData);
      if (!got.startsWith("HTTP/1.1 200")) reject(new Error(got.split("\r\n")[0]));
      else resolve(s);
    };
    s.on("data", onData);
  });
}

export interface Answer {
  status: number;
  body: string;
  headers: http.IncomingHttpHeaders;
  /** The answer ended before it was whole. */
  cut: boolean;
}
/** What a sandboxed process does: CONNECT through the proxy, TLS with the given trust, then an HTTPS request. */
export async function request(
  proxyPort: number,
  host: string,
  trust: string | string[],
  o: { path?: string; method?: string; headers?: Record<string, string>; body?: string; port?: number } = {},
): Promise<Answer> {
  const raw = await tunnel(proxyPort, `${host}:${o.port ?? 443}`);
  const sock = tls.connect({ socket: raw, servername: host, ca: trust });
  await new Promise<void>((res, rej) => {
    sock.once("secureConnect", res);
    sock.once("error", rej);
  });
  const agent = new https.Agent();
  (agent as unknown as { createConnection: () => tls.TLSSocket }).createConnection = () => sock;
  return new Promise((resolve, reject) => {
    const r = https.request(
      {
        host,
        ...(o.port ? { port: o.port } : {}),
        method: o.method ?? "GET",
        path: o.path ?? "/",
        headers: o.headers,
        agent,
      },
      (res) => {
        let body = "";
        let done = false;
        const end = (cut: boolean): void => {
          if (done) return;
          done = true;
          resolve({ status: res.statusCode ?? 0, body, headers: res.headers, cut });
        };
        res.on("data", (c) => (body += c));
        res.on("end", () => end(false));
        res.on("aborted", () => end(true));
        res.on("error", () => end(true));
        res.on("close", () => end(!res.complete));
      },
    );
    r.on("error", reject);
    r.end(o.body);
  });
}

export async function rig(
  hosts: string[] = ["api.example.com", "other.example.com"],
  w?: Awaited<ReturnType<typeof world>>,
) {
  const real = w ?? (await world());
  const edge = createSecretEdge();
  const events: EgressEvent[] = [];
  const proxy = createEgressProxy({
    allow: hosts,
    ports: [443, 8443],
    lookup: PUBLIC,
    secrets: edge,
    connect: async () => net.connect(real.port, "127.0.0.1"),
    onEvent: (e) => events.push(e),
  });
  const { port } = await proxy.listen();
  return {
    w: real,
    edge,
    events,
    port,
    close: async () => {
      await proxy.close();
      real.close();
      edge.close();
    },
  };
}
export const hostOnly = (e: EgressEvent) => ({ host: e.host, ...e.secret });
