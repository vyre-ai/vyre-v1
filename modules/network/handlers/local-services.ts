// "Services on this server" (rc.48): the endpoints on the server's own computer or network (a Document Studio on the same Mac, reached from the containers as http://host.docker.internal:4460) that a Space
// admin approves, one address at a time. The network guard (lib/net-guard.ts, lib/public-fetch.ts) lets exactly these through for remote MCP servers and the automation HTTP step; everything else
// private stays refused and cloud metadata is never allowed (lib/local-services.ts). Each add and each removal is an event, so the audit holds who approved what. The key such a service needs lives in the Vault.
import { parseLocalService, serviceAddress } from "../../../lib/local-services.ts";
import { asRow, failWith } from "./status.ts";
import type { NetworkCtx } from "./status.ts";

type In = Record<string, unknown>;
/** More than this is a list nobody reads and a guard that has grown past what an admin can hold in mind. */
const MAX_SERVICES = 50;
const hex = (b: ArrayBuffer): string => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" ? v : typeof v === "bigint" ? Number(v) : 0);

interface Service {
  serviceId: string;
  address: string;
  scheme: "http" | "https";
  host: string;
  port: number;
  pathPrefix?: string;
  label?: string;
  addedBy: string;
  addedAt: number;
}

function rows(ctx: NetworkCtx): Service[] {
  return ctx.db
    .all(
      "SELECT service_id, address, scheme, host, port, path_prefix, label, added_by, added_at FROM network_local_service ORDER BY added_at, service_id",
    )
    .map(asRow)
    .flatMap((r) =>
      r
        ? [
            {
              serviceId: str(r["service_id"]),
              address: str(r["address"]),
              scheme: str(r["scheme"]) === "https" ? ("https" as const) : ("http" as const),
              host: str(r["host"]),
              port: num(r["port"]),
              ...(str(r["path_prefix"]) !== "" ? { pathPrefix: str(r["path_prefix"]) } : {}),
              ...(str(r["label"]) !== "" ? { label: str(r["label"]) } : {}),
              addedBy: str(r["added_by"]),
              addedAt: num(r["added_at"]),
            },
          ]
        : [],
    );
}

export async function localServices(ctx: NetworkCtx, _input: In) {
  return { services: rows(ctx) };
}

export async function localServiceAdd(ctx: NetworkCtx, input: { address: string; label?: string }) {
  const parsed = parseLocalService(String(input.address ?? ""));
  if ("why" in parsed) return failWith(ctx.trace.traceId, "validation.bad_input", parsed.why, { field: "address" });
  const address = serviceAddress(parsed.service);
  const held = rows(ctx);
  const same = held.find((s) => s.address === address);
  // adding what is already approved changes nothing and says so by returning the row (a retried call is the same call)
  if (same) return { service: same, added: false };
  if (held.length >= MAX_SERVICES)
    return failWith(
      ctx.trace.traceId,
      "validation.precondition_failed",
      `This server already allows ${MAX_SERVICES} services. Remove one you no longer use first.`,
    );
  const label = typeof input.label === "string" ? input.label.trim().slice(0, 60) : "";
  const serviceId = `lsv_${hex(globalThis.crypto.getRandomValues(new Uint8Array(8)).buffer)}`;
  const { scheme, host, port, pathPrefix } = parsed.service;
  ctx.db.run(
    "INSERT INTO network_local_service (service_id, address, scheme, host, port, path_prefix, label, added_by, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    serviceId,
    address,
    scheme,
    host,
    port,
    pathPrefix ?? null,
    label || null,
    ctx.principal.id,
    ctx.now(),
  );
  ctx.emit("network.local_service_added", `service/${serviceId}`, {
    serviceId,
    address,
    ...(label ? { label } : {}),
  });
  const service = rows(ctx).find((s) => s.serviceId === serviceId)!;
  return { service, added: true };
}

export async function localServiceRemove(ctx: NetworkCtx, input: { serviceId: string }) {
  const found = rows(ctx).find((s) => s.serviceId === input.serviceId);
  if (!found) return { removed: false };
  ctx.db.run("DELETE FROM network_local_service WHERE service_id = ?", found.serviceId);
  ctx.emit("network.local_service_removed", `service/${found.serviceId}`, {
    serviceId: found.serviceId,
    address: found.address,
  });
  return { removed: true };
}
