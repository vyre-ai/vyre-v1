// What the Forms window asks the Space, by name (live.ts maps each name to one capability; sample.ts answers them with none).
import type { CapMap } from "../../../../generated/types.ts";

export type Form = CapMap["forms.list"]["out"]["forms"][number];
export type FormList = CapMap["forms.list"]["out"];
export type Asked = CapMap["forms.get"]["out"]["fields"][number];
export type FormOne = CapMap["forms.get"]["out"];
/** A record type: what a form writes into. */
export interface RecordType {
  id: string;
  name: string;
}
export type Question = Pick<CapMap["schema.types.get"]["out"]["type"]["fields"][number], "key" | "title" | "type" | "required">;
export type Published = CapMap["forms.publish"]["out"];
