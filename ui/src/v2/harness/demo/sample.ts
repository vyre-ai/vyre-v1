import type { SampleSet } from "../../provider/types.ts";

let n = 3;
let items = [
  { id: "1", title: "Review the Rivera intake", who: "Mira" },
  { id: "2", title: "Send the engagement letter", who: "Sam" },
  { id: "3", title: "Call the court clerk", who: "You" },
];

export const sample: SampleSet = {
  "items.list": () => items,
  "items.add": (input, h) => {
    items = [
      ...items,
      { id: String(++n), title: String((input as { title?: string })?.title ?? "New item"), who: "You" },
    ];
    h.invalidate();
    return { ok: true };
  },
};
