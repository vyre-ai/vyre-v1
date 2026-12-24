// Loaded into every thread of the server under test (node --import): its clock runs ahead of the real one by the number of ms
// in the file "month-ahead" of the folder VYRE_MONTH_DIR. The file outlives a kill, so a server that starts again is on the same day.
import fs from "node:fs";
import path from "node:path";

const file = path.join(process.env["VYRE_MONTH_DIR"] ?? "", "month-ahead");
const Real = Date;
let ahead = 0;
let readAt = -Infinity;
const now = (): number => {
  const t = performance.now();
  if (t - readAt > 20) {
    readAt = t;
    if (fs.existsSync(file)) ahead = Number(fs.readFileSync(file, "utf8")) || ahead;
  }
  return Real.now() + ahead;
};
globalThis.Date = new Proxy(Real, {
  construct: (target, args, self) => Reflect.construct(target, args.length === 0 ? [now()] : args, self) as Date,
  apply: () => new Real(now()).toString(),
  get: (target, key) => (key === "now" ? now : Reflect.get(target, key)),
});
