// The plan behind an install card (install.ts), and the Install press.
import type { CapMap } from "../../../../generated/types.ts";
import type { LiveMap, LiveMaps } from "../provider/types.ts";

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

export const installPlan: LiveMap = {
  cap: "install.get",
  input: (i) => ({ planId: str(obj(i)["planId"]) }),
  out: (raw) => (raw as CapMap["install.get"]["out"]).plan,
};

export const installActs: NonNullable<LiveMaps["act"]> = {
  // for the person who asked, or for the agent that did when it runs beside one; the same plan is applied once however often it is pressed
  "room.install.apply": { cap: "install.apply", input: (i) => ({ planId: str(obj(i)["planId"]), ...(str(obj(i)["agentId"]) ? { for: "agent", agentId: str(obj(i)["agentId"]) } : { for: "me" }), idempotencyKey: `install-${str(obj(i)["planId"])}` }), out: () => ({ ok: true }) },
};
