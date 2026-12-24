// A month in which somebody leaves while every plan is full (support/month-leaving.ts). VYRE_MONTHS_LEAVING plays others: "3 5 6".
import { monthsLeaving } from "./support/month-leaving.ts";

const list = (v: string): number[] => v.split(" ").filter(Boolean).map(Number);
monthsLeaving(list(process.env["VYRE_MONTHS_LEAVING"] ?? "1"));
