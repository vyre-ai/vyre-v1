// Made-up slides for the harness only; a real screen shows the company's own slides or says it has none.
import { DataError } from "../provider/types.ts";
import type { SampleSet } from "../provider/types.ts";
import type { Fields, Show, Slide } from "./queries.ts";

let next = 5;
let slides: Slide[] = [
  { id: "s1", kind: "number", number: "booked calls", as: "places", goal: 5, by: "2027-01-31", period: "month", figure: { known: true, value: 3, was: 2, wasName: "November", periodName: "This month" } },
  { id: "s2", kind: "countdown", text: "the move", date: "2027-02-05" },
  { id: "s3", kind: "text", text: "Welcome, Tidewater" },
  { id: "s4", kind: "number", number: "payments", title: "Money", as: "bar", goal: 25000, period: "month", colour: "moss", figure: { known: true, value: 18420, currency: "USD", periodName: "This month" } },
];

let screens: string[] = [];

export const sample: SampleSet = {
  "session.space": () => ({ id: "space_1", kind: "company", name: "Northwind" }),
  "tv.show": (_input, h): Show => ({ slides: slides.map((s) => ({ ...s })), today: new Date(h.now()).toISOString().slice(0, 10), canChange: true, screens: [...screens] }),
  "tv.pair": (input) => {
    // the harness has one TV nobody can read, so any code but this one lets it in
    if ((input as { code: string }).code === "ZZZZ") throw new DataError("That code is not on any TV. Read it again, or start the TV again.");
    screens = ["tvp_sample"];
    return { id: "tvp_sample" };
  },
  "tv.stop": (input) => {
    screens = screens.filter((id) => id !== (input as { id: string }).id);
    return { ok: true };
  },
  "tv.add": (input) => {
    const id = `s${next++}`;
    slides = [...slides, { id, ...(input as { slide: Fields }).slide }];
    return { id };
  },
  "numbers.list": () => ["booked calls", "payments", "replies", "new replies"],
  "tv.change": (input) => {
    const { id, slide } = input as { id: string; slide: Fields };
    slides = slides.map((s) => (s.id === id ? { id, ...slide } : s));
    return { ok: true };
  },
  "tv.move": (input) => {
    const { id, to } = input as { id: string; to: number };
    const moved = slides.find((s) => s.id === id)!;
    slides = slides.filter((s) => s.id !== id);
    slides.splice(to, 0, moved);
    return { ok: true };
  },
  "tv.remove": (input) => {
    slides = slides.filter((s) => s.id !== (input as { id: string }).id);
    return { ok: true };
  },
};
