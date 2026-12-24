// One handler per tv capability (lane L3).
import { code, pair, screen, screens, stop } from "./pair.ts";
import { show } from "./show.ts";
import { add, change, move, remove } from "./slides.ts";

export const handlers = {
  "tv.show": show,
  "tv.add": add,
  "tv.change": change,
  "tv.move": move,
  "tv.remove": remove,
  "tv.code": code,
  "tv.pair": pair,
  "tv.screen": screen,
  "tv.screens": screens,
  "tv.stop": stop,
};
