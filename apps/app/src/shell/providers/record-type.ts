// Which type a record has, when a link carries only its id.
import { isDenial } from "../reach/target.ts";
import type { ShellRuntime } from "./runtime.tsx";

export async function resolveRecordType(call: ShellRuntime["call"], recordId: string, hint?: string): Promise<string> {
  if (hint) {
    await call("records.get", { type: hint, recordId });
    return hint;
  }
  const out = (await call("schema.types.list", {})) as { types: Array<{ key: string }> };
  for (const type of out.types) {
    try {
      await call("records.get", { type: type.key, recordId });
      return type.key;
    } catch (e) {
      const code =
        (e as { code?: string; error?: { code?: string } }).code ?? (e as { error?: { code?: string } }).error?.code;
      // a type this person may not read says nothing about the record: it may be of the next one
      if (!code || !(isDenial({ code }) || /denied/.test(code))) throw e;
    }
  }
  throw Object.assign(new Error("That record is unavailable or you do not have access."), { code: "validation.not_found" });
}
