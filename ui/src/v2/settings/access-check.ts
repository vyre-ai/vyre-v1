// Check access, exceptions to roles and access reviews, on the Approvals page of Settings. Drawn only for somebody the server lets read them.
import { esc as E } from "./esc.ts";
import { makeAsk } from "./access-check-ask.ts";
import { mapsAccessCheckData, type Person } from "./access-check-data.ts";
import { makeExceptions } from "./access-check-exceptions.ts";
import { makeShared } from "./access-check-pick.ts";
import { makeReviews } from "./access-check-reviews.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";

export const mapsAccessCheck: Maps = mapsAccessCheckData;

function make(c: Part): Own {
  const shared = makeShared(c);
  let people: Person[] | null = null;
  const checker = makeAsk(c, shared, () => people);
  const exceptions = makeExceptions(c, shared, () => people);
  const reviews = makeReviews(c, shared);
  const readable = () => exceptions.readable() || reviews.readable();

  async function load(): Promise<void> {
    await Promise.all([exceptions.load(), reviews.load()]);
    // somebody refused both is asked nothing more
    if (!readable()) return;
    people = (await c.ask("chk.people").catch(() => null)) ?? null;
    await checker.load();
    c.redraw();
  }

  return {
    load,
    html() {
      if (!readable()) return "";
      return checker.html() + (shared.s.note ? c.L(E(shared.s.note)) : "") + exceptions.html() + reviews.html();
    },
    press(name, id) {
      if (name === "open") shared.toggle(id);
      else if (name === "find") { shared.s.term = shared.s.typed; c.redraw(); }
      else if (name === "pick") {
        const cut = id.indexOf(":"), slot = id.slice(0, cut), value = id.slice(cut + 1);
        shared.s.open = "";
        if (!checker.picked(slot, value)) exceptions.picked(slot, value);
      }
      else if (!checker.press(name, id) && !exceptions.press(name, id)) reviews.press(name, id);
    },
    input(key, value) { if (key === "q") shared.s.typed = value; else exceptions.input(key, value); },
  };
}

export const partAccessCheck: OwnDef = { page: "permissions", prefix: "chk", make };
