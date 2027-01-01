// The people row says who is here, since when someone is not, and nothing when that cannot be read.
process.env["TZ"] = "UTC";
import test from "node:test";
import assert from "node:assert/strict";
import { fromDevice } from "./device-first.ts";
import { around, listHtml } from "./list.ts";
import { maps } from "./live.ts";
import { loadEveryone } from "./model.ts";

const now = Date.UTC(2026, 11, 17, 16, 0, 0);
const HOUR = 3_600_000;
const reads = (presence: () => unknown) => async (q: string): Promise<unknown> => {
  if (q === "team.list") return { members: [] };
  if (q === "session.principals") return [{ id: "u1", name: "Ada" }, { id: "u2", name: "Bo" }];
  if (q === "team.presence") return presence();
  return null;
};
const rows = async (presence: () => unknown): Promise<string> => listHtml(await loadEveryone({ get: reads(presence) } as never), "", now);
const said = (state: "online" | "away" | "offline", lastSeenAt?: number): string => around({ id: "u", name: "Ada", presence: { personId: "u", state, ...(lastSeenAt === undefined ? {} : { lastSeenAt }) } }, now);

test("online is Here, away and offline say since when", async () => {
  const answer = maps.get!["team.presence"]!.out!({ people: [{ personId: "u1", state: "online", lastSeenAt: now }, { personId: "u2", state: "offline", lastSeenAt: Date.UTC(2026, 11, 17, 14, 20) }] }, {});
  const html = await rows(() => answer);
  assert.match(html, /Ada<\/b><span class="nw">Here<\/span>/);
  assert.match(html, /Bo<\/b><span class="nw">Away since 14:20<\/span>/);
});

test("a day that is not today is named, and with no time it is only Away", () => {
  assert.equal(said("away", now - 20 * HOUR), "Away since yesterday 20:00");
  assert.equal(said("offline", now - 72 * HOUR), "Away since Mon 16:00");
  assert.equal(said("offline", Date.UTC(2026, 11, 4, 9, 5)), "Away since Fri 4 Dec 09:05");
  assert.equal(said("offline"), "Away");
});

test("a read that is refused leaves the names alone", async () => {
  const html = await rows(() => {
    throw new Error("refused");
  });
  assert.match(html, /Ada<\/b><\/span>/);
  assert.doesNotMatch(html, />Here<|Away/);
});

test("what this device saved never says who is here", async () => {
  const get = reads(() => ({ people: [{ personId: "u1", state: "online" }] }));
  const saved = await fromDevice({ get, peek: get } as never, "", null);
  assert.equal(saved!.everyone.people[0]!.presence, undefined);
});
