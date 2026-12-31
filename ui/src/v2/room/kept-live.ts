// What the memory mark asks of the server: the person's own newest facts, and one taken back.
const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

export const keptGet = {
  "room.kept": {
    cap: "memory.facts.list",
    input: () => ({ fromMe: true, status: ["current"], limit: 50 }),
    out: (raw: unknown) => {
      const facts = obj(raw)["facts"];
      return (Array.isArray(facts) ? facts.map(obj) : []).map((f) => ({ id: str(f["factId"]), text: str(f["text"]), at: Number(f["learnedAt"]) || 0, ...(/^th_/.test(str(f["sourceRef"])) ? { thread: str(f["sourceRef"]) } : {}) }));
    },
  },
};

export const keptAct = {
  "room.unkeep": { cap: "memory.undo", input: (i: unknown) => ({ factId: str(obj(i)["id"]) }), out: () => ({ ok: true }) },
};
