// One handler per numbers capability (lane L3).
import { approve, dismiss, getNumber, listNumbers, setMine, suggest } from "./meanings.ts";
import { things } from "./things.ts";
import { typeIn, value } from "./value.ts";

export const handlers = {
  "numbers.list": listNumbers,
  "numbers.get": getNumber,
  "numbers.value": value,
  "numbers.things": things,
  "numbers.suggest": suggest,
  "numbers.approve": approve,
  "numbers.dismiss": dismiss,
  "numbers.mine": setMine,
  "numbers.type": typeIn,
};
