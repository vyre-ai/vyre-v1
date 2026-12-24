// The room as the product states it (huddles.get, the hroster frame) turned into what the screen draws. Pure.
import type { Call, HuddleRoom, Member } from "./queries.ts";

const memberOf = (p: HuddleRoom["parties"][number], me: string): Member => ({
  id: p.who,
  name: p.who === me ? "You" : p.name ?? p.who,
  role: p.kind === "agent" ? "Agent" : p.who === me ? "You" : p.kind === "outside" ? "Guest" : "Joined",
  agent: p.kind === "agent",
});

/** Everyone who is in the room now, who has the floor, and whether I am muted. What was said and kept stays as it was (those come from other reads). */
export function callFromHuddle(h: HuddleRoom, me: string, prev?: Call | null): Call {
  const inRoom = h.parties.filter((p) => p.state === "in");
  const speaker = h.floor ?? inRoom.find((p) => p.speaking)?.who ?? null;
  const mine = inRoom.find((p) => p.who === me);
  return {
    id: h.huddleId, mode: "huddle", project: prev?.project ?? "Huddle", sub: prev?.sub ?? "Huddle",
    cast: inRoom.map((p) => memberOf(p, me)), speaking: speaker, captions: prev?.captions ?? [], keeps: prev?.keeps ?? [],
    muted: mine?.muted === true, bringable: prev?.bringable ?? [],
  };
}
