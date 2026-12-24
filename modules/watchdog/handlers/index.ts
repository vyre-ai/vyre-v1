// One handler per watchdog capability.
import { add, list, remove } from "./rules.ts";

export const handlers = {
  "watchdog.rules.add": add,
  "watchdog.rules.list": list,
  "watchdog.rules.remove": remove,
};
