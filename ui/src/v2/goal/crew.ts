// Who is on a goal's project, on a phone: one line under the lead saying who can see it, an Add button, and the sheet both open. The server decides who may add; the button is only drawn for who can.
import { esc } from "../esc.ts";
import { face, person } from "./faces.ts";

export interface CrewRow { id: string; name: string; kind: "person" | "agent" | "group" }
export interface Crew { projectId: string; members: CrewRow[]; others: CrewRow[]; canAdd: boolean }

const mark = (r: CrewRow, s: number): string => (r.kind === "agent" ? face(r.id, s, "idle", r.name) : person(s, r.name));

/** "Only you", "You and Ana", "You, Ana and 2 more": the people on the project. Agents work on it; they are not counted as who can see it. */
export function seenBy(c: Crew, me: string): string {
  const people = c.members.filter((m) => m.kind !== "agent");
  const names = [...(people.some((m) => m.id === me) ? ["You"] : []), ...people.filter((m) => m.id !== me).map((m) => m.name)];
  if (!names.length) return "No people on it";
  if (names.length === 1) return names[0] === "You" ? "Only you" : `Only ${names[0]}`;
  return names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

export function crewRow(c: Crew, me: string): string {
  const faces = c.members.slice(0, 4).map((m) => mark(m, 24)).join("");
  return `<div class="g-crew"><button class="g-crew-who" data-ga="crew" aria-label="Who is on this project"><span class="g-crew-f">${faces}</span><span>${esc(seenBy(c, me))}</span></button>${c.canAdd ? '<button class="g-crew-add" data-ga="crew">+ Add</button>' : ""}</div>`;
}

/** `lead` is the goal's lead while it runs: listed first with "Leads", member of the project or not, and never offered to add. */
export function crewSheet(c: Crew, me: string, busy: string, failed: string, lead?: { id: string; name: string }): string {
  const row = (r: CrewRow, right: string): string => `<li>${mark(r, 28)}<b>${esc(r.id === me ? "You" : r.name)}</b>${right}</li>`;
  const listed: CrewRow[] = lead ? [c.members.find((m) => m.id === lead.id) ?? { ...lead, kind: "agent" }, ...c.members.filter((m) => m.id !== lead.id)] : c.members;
  const on = listed.map((m) => row(m, `<span>${m.id === lead?.id ? "Leads" : m.kind === "agent" ? "Agent" : ""}</span>`)).join("");
  const others = c.others.filter((o) => o.id !== lead?.id);
  const add = c.canAdd && others.length
    ? `<h4>Add</h4><p>Who you add sees everything in this project.</p><ul>${others.map((o) => row(o, `<button data-ga="crew-add" data-k="${esc(o.id)}" aria-label="Add ${esc(o.name)}"${busy ? " disabled" : ""}>${busy === o.id ? "Adding" : "Add"}</button>`)).join("")}</ul>`
    : "";
  return `<button class="g-crew-scrim" data-ga="crew-close" aria-label="Close"></button><div class="g-crew-sheet" role="dialog" aria-modal="true" aria-label="Who is on this project" data-closes=".v2-goal .g-crew-scrim"><h4>On this project</h4><ul>${on}</ul>${failed ? `<p role="alert">${esc(failed)}</p>` : ""}${add}</div>`;
}
