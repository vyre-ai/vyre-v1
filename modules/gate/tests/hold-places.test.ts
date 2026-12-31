// The words for a change of members: who and where, read as the person who is asked; nothing at all when either has no name.
import assert from "node:assert/strict";
import { test } from "node:test";
import { holdSentence } from "../../../lib/hold-words.ts";
import { cardRows } from "../../../lib/hold-rows.ts";
import { placeOf, placeRows } from "../handlers/hold-places.ts";
import type { GateCtx } from "../projections.ts";

const ctx = (readers: string[]): GateCtx =>
  ({
    readAs: async (who: { principal: { id: string } }, cap: string, input: { principal?: { id: string } }) => {
      if (!readers.includes(who.principal.id)) throw new Error("no access");
      if (cap === "access.principals.get") return { principal: { name: input.principal!.id === "usr_ben" ? "Ben Ali" : "Mira" } };
      return { group: { name: "Sales" } };
    },
  }) as unknown as GateCtx;

const input = { groupId: "grp_1", member: { kind: "person", id: "usr_ben" } };

test("a group change names the person and the group", async () => {
  const place = await placeOf(ctx(["usr_anna"]), "access.groups.remove_member", input, "usr_anna");
  assert.equal(holdSentence("Mira", "access.groups.remove_member", input, { place: place! }), "Mira wants to take Ben Ali out of the group Sales");
});

test("no names for somebody who may not read them, or with nobody to read as", async () => {
  assert.equal(await placeOf(ctx(["usr_anna"]), "access.groups.add_member", input, "usr_zed"), null);
  assert.equal(await placeOf(ctx(["usr_anna"]), "access.groups.add_member", input, undefined), null);
});

test("a share names who gets in, what they may do and the thing, and says when it is a guest", async () => {
  const world = {
    readAs: async (_who: unknown, cap: string, i: { principal?: { id: string } }) => {
      if (cap === "access.principals.get") return { principal: i.principal!.id === "usr_tess" ? { name: "Tess", roles: ["rol_guest"] } : { name: "Ben", roles: ["rol_member"] } };
      if (cap === "threads.get") return { thread: { members: [{ kind: "person", id: "usr_tess" }] } };
      return { [cap.split(".")[0]!.replace(/s$/, "")]: { title: "Clinic move" }, folder: { name: "Plans" } };
    },
  } as unknown as GateCtx;
  const say = async (resource: unknown, subject: unknown, more: Record<string, unknown> = {}): Promise<string | null> => {
    const i = { resource, subject, level: "view", ...more };
    const place = await placeOf(world, "access.share", i, "usr_anna");
    return place && holdSentence("Mira", "access.share", i, { place });
  };
  const [tess, ben] = [{ kind: "person", id: "usr_tess" }, { kind: "person", id: "usr_ben" }];
  assert.equal(await say({ type: "project", id: "p" }, tess), "Mira wants to let Tess (guest) open the project Clinic move");
  assert.equal(await say({ type: "folder", id: "f" }, ben, { level: "edit", reshare: true }), "Mira wants to let Ben edit and share on the folder Plans");
  assert.equal(await say({ type: "folder", id: "f" }, { kind: "link", id: "l" }), "Mira wants to let anyone with the link open the folder Plans");
  assert.equal(await say({ type: "folder", id: "f" }, { kind: "group", id: "grp_everyone" }), "Mira wants to let everyone in the Space open the folder Plans");
  assert.equal(await say({ type: "thread", id: "t" }, ben), "Mira wants to let Ben open the chat with Tess", "a guest in the chat does not make Ben one");
  const inFiles = { fileId: "fil_1", subject: tess, level: "view" };
  const place = await placeOf(world, "files.share", inFiles, "usr_anna");
  assert.equal(place && holdSentence("Mira", "files.share", inFiles, { place }), "Mira wants to let Tess (guest) open the file Clinic move", "the Share of Files says the same");
  assert.equal(await say({ type: "vyre_unknown", id: "x" }, ben), null, "a thing with no name is not asked about");
});

test("a calendar has a name", async () => {
  const world = {
    readAs: async (_who: unknown, cap: string) =>
      cap === "access.principals.get" ? { principal: { name: "Tess", roles: ["rol_guest"] } } : cap === "calendar.list_calendars" ? { calendars: [{ id: "cal_0", title: "Home" }, { id: "cal_1", title: "Clinic hours" }] } : {},
  } as unknown as GateCtx;
  const i = { resource: { type: "calendar", id: "cal_1" }, subject: { kind: "person", id: "usr_tess" }, level: "view" };
  const place = await placeOf(world, "access.share", i, "usr_anna");
  assert.equal(place && holdSentence("Mira", "access.share", i, { place }), "Mira wants to let Tess (guest) open the calendar Clinic hours");
  assert.equal(await placeOf(world, "access.share", { ...i, resource: { type: "calendar", id: "cal_9" } }, "usr_anna"), null);
});

test("a new channel names who gets into it, guests first", async () => {
  const people: Record<string, unknown> = { usr_tess: { name: "Tess", roles: ["rol_guest"] }, usr_ben: { name: "Ben", roles: ["rol_member"] }, usr_anna: { name: "Anna", roles: ["rol_member"] } };
  const world = {
    readAs: async (_who: unknown, cap: string, i: { principal?: { id: string } }) => {
      const principal = cap === "access.principals.get" ? people[i.principal!.id] : undefined;
      if (!principal) throw new Error("no access");
      return { principal };
    },
  } as unknown as GateCtx;
  const say = async (more: Record<string, unknown>): Promise<string | null> => {
    const i = { name: "deals", visibility: "invite", ...more };
    const place = await placeOf(world, "channels.create", i, "usr_anna");
    return place && holdSentence("Mira", "channels.create", i, { place });
  };
  assert.equal(await say({ memberIds: ["usr_anna", "usr_tess"] }), "Mira wants to make the channel #deals and add Tess (guest)");
  assert.equal(await say({ memberIds: ["usr_ben", "usr_ben", "usr_ben", "usr_ben", "usr_tess"] }), "Mira wants to make the channel #deals and add Tess (guest) and Ben");
  assert.equal(await say({ visibility: "public", memberIds: ["usr_tess"] }), "Mira wants to make the channel #deals for everyone in the Space and add Tess (guest)");
  assert.equal(await say({ visibility: "public" }), "Mira wants to make the channel #deals for everyone in the Space");
  assert.equal(await say({ folderId: "fld_1" }), "Mira wants to make the channel #deals");
  assert.equal(await say({ memberIds: ["usr_gone"] }), null, "somebody with no name is not asked about");
});

test("a held change to a note says which note, and who gets what", async () => {
  const people: Record<string, unknown> = { usr_tess: { name: "Tess", roles: ["rol_guest"] }, usr_ben: { name: "Ben", roles: ["rol_member"] } };
  const notes: Record<string, unknown> = { not_1: { title: "Lab 8", mine: true }, not_2: { title: "", body: "Call the bank\nPIN 1234", mine: true }, not_3: { title: "Rota", mine: false }, not_4: { title: "", body: "", mine: true } };
  const world = {
    readAs: async (who: { principal: { id: string } }, cap: string, i: { principal?: { id: string }; noteId?: string }) => {
      if (who.principal.id !== "usr_anna") throw new Error("no access");
      if (cap === "access.principals.get") return { principal: people[i.principal!.id] };
      return { note: notes[i.noteId!] && { noteId: i.noteId, ...(notes[i.noteId!] as object) } };
    },
  } as unknown as GateCtx;
  const say = async (cap: string, i: Record<string, unknown>, viewer = "usr_anna"): Promise<string | null> => {
    const place = await placeOf(world, cap, i, viewer);
    return place && holdSentence("Mira", cap, i, { place });
  };
  assert.equal(await say("notes.delete", { noteId: "not_1" }), "Mira wants to delete the note “Lab 8”");
  assert.equal(await say("notes.delete", { noteId: "not_2" }), "Mira wants to delete the note “Call the bank”", "a note with no title is known by its first line");
  assert.equal(await say("notes.delete", { noteId: "not_3" }), "Mira wants to take the note “Rota” off your notes", "somebody else's note stays theirs");
  assert.equal(await say("notes.delete", { noteId: "not_4" }), "Mira wants to delete a note without words");
  assert.equal(await say("notes.delete", { noteId: "not_9" }), null, "a note they can not read is not asked about");
  assert.equal(await say("notes.delete", { noteId: "not_1" }, "usr_zed"), null);
  assert.equal(await say("notes.set_owner", { noteId: "not_1", personId: "usr_ben" }), "Mira wants to make Ben the owner of the note “Lab 8”");
  assert.equal(await say("notes.set_owner", { noteId: "not_1", personId: "usr_gone" }), null);
  const both = [{ personId: "usr_ben", role: "remove" }, { personId: "usr_tess", role: "edit" }];
  assert.equal(await say("notes.share", { noteId: "not_1", people: both, space: "view" }), "Mira wants to share the note “Lab 8”: everyone in the Space can open it, Tess (guest) can edit it, Ben no longer gets it");
  assert.equal(await say("notes.share", { noteId: "not_1", people: [{ personId: "usr_gone", role: "view" }] }), null);
  assert.equal(await say("notes.share", { noteId: "not_1" }), null, "a share with nobody in it is not asked about");
});

test("deleting or leaving a chat says which chat, who else is in it and when it began", async () => {
  const threads: Record<string, unknown> = {
    named: { title: "Lunch", createdAt: Date.UTC(2026, 11, 30, 9, 5), members: [{ kind: "person", id: "usr_anna" }, { kind: "person", id: "usr_ben" }], agents: [{ agentId: "agt_mira" }] },
    bare: { createdAt: Date.UTC(2026, 11, 30, 9, 5), members: [{ kind: "person", id: "usr_anna" }], agents: [] },
    hidden: { title: "Pay", members: [{ kind: "person", id: "usr_anna" }, { kind: "person", id: "usr_gone" }] },
  };
  const world = {
    now: () => Date.UTC(2026, 11, 31),
    readAs: async (_who: unknown, cap: string, i: { threadId?: string; principal?: { id: string } }) => {
      if (cap === "threads.get") return { thread: threads[i.threadId!] };
      const name = { usr_ben: "Ben Ali", agt_mira: "Mira" }[i.principal!.id];
      if (!name) throw new Error("no access");
      return { principal: { name } };
    },
  } as unknown as GateCtx;
  const say = async (cap: string, threadId: string): Promise<string | null> => {
    const place = await placeOf(world, cap, { threadId }, "usr_anna");
    return place && holdSentence("Juno", cap, { threadId }, { place });
  };
  assert.equal(await say("threads.delete", "named"), "Juno wants to delete the chat “Lunch” with Ben Ali and Mira, which you can bring back");
  assert.equal(await say("threads.leave", "named"), "Juno wants to take you out of the chat “Lunch” with Ben Ali and Mira");
  assert.equal(await say("threads.delete", "bare"), "Juno wants to delete the chat started Wed 30 Dec, 9:05 AM UTC, which you can bring back");
  assert.equal(await say("threads.leave", "hidden"), null, "people who can not be named are never left off the card");
  assert.equal(cardRows("threads.delete", [{ label: "Chat", text: "x" }]).length, 1, "the chat card shows these rows");
  assert.deepEqual(placeRows("threads.leave", (await placeOf(world, "threads.leave", { threadId: "named" }, "usr_anna"))!), [
    { label: "Chat", text: "Lunch" },
    { label: "Others in it", text: "Ben Ali and Mira" },
    { label: "Started", text: "Wed 30 Dec, 9:05 AM UTC" },
  ]);
});
