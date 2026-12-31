// A setting whose value is a page of words (the reviewer's rules): a tall box under its row, saved when you leave it. Escape puts back what was there.
import { useState } from "react";
import type { ReactElement } from "react";
import { TextField } from "../../../../../ui/src/TextField/index.tsx";

export function LongText({ value, label, testID, onCommit }: { value: string; label: string; testID?: string; onCommit(v: string): void }): ReactElement {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <TextField
      multiline
      accessibilityLabel={label}
      testID={testID}
      value={draft ?? value}
      onChangeText={setDraft}
      onBlur={() => {
        if (draft !== null && draft !== value) onCommit(draft);
        setDraft(null);
      }}
      onKeyPress={
        ((e: { key: string }) => {
          if (e.key === "Escape") setDraft(null);
        }) as never
      }
      style={{ width: "100%" as unknown as number, height: 280, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13, textAlignVertical: "top" }}
    />
  );
}
