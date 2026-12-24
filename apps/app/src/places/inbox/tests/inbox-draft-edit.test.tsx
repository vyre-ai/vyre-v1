import React from "react";
(globalThis as unknown as { React: unknown }).React = React;
import test from "node:test";
import assert from "node:assert/strict";
import { act, useState } from "react";
import type { ReactElement } from "react";
import { TextInput } from "react-native";
import { createRoot } from "test-renderer";
import { find, flush, installDom, mount, press, textOf, typeInto } from "../../../../../../ui/src/testing/dom.ts";
import { DraftBlock } from "../contacttab/parts.tsx";
import { draftCards } from "../contacttab/model.ts";
import { createContactTabSample } from "../contacttab/sample.ts";

installDom();
const mk = (text: string) => ({ text, subject: "S", to: [{ address: "elena@mail.example" }], cc: [], bcc: [], fileIds: [], files: [], stamp: `mark:${text}` });
const base = draftCards(
  createContactTabSample().replica.run("mail.drafts.list", { contactId: "ct_elena" })!.data.drafts,
  new Map(),
  new Map([["agt_intake", "Intake"]]),
)[0]!;

for (const refreshed of [false, true]) {
  test(`Save does not replace a correction made while the editor was open (list refreshed: ${refreshed})`, async () => {
    let now = mk("The fee is 30.");
    let refresh: (at: number) => void = () => undefined;
    function World(): ReactElement {
      const [at, setAt] = useState(base.updatedAt);
      refresh = setAt;
      return (
        <DraftBlock
          d={{ ...base, updatedAt: at }}
          load={async () => now as never}
          onSend={async () => "Sent"}
          onDrop={async () => undefined}
          onSave={async (text, _subject, stamp) => {
            if (stamp !== now.stamp) throw new Error("This draft changed since you read it.");
            now = mk(text);
          }}
          editor={({ value, onChange, label }) => <TextInput testID="stub-editor" accessibilityLabel={label} value={value} onChangeText={onChange} multiline />}
        />
      );
    }
    const root = await mount(createRoot, <World />);
    await flush();
    await press(find(root, `draft:${base.id}-edit`));
    await typeInto(find(root, "stub-editor")!, "The fee is 30. Thanks!");
    now = mk("Corrected: the fee is 90.");
    if (refreshed) {
      await act(async () => refresh(base.updatedAt + 1000));
      await flush();
    }
    for (let i = 0; i < 2; i++) {
      await press(find(root, `draft:${base.id}-save`));
      await flush();
      assert.equal(now.text, "Corrected: the fee is 90.");
      assert.match(textOf(root), /changed since/);
    }
    // Cancel shows the correction, and that one can be edited
    await press(find(root, `draft:${base.id}-cancel`));
    await flush();
    assert.match(textOf(root), /the fee is 90/);
    await press(find(root, `draft:${base.id}-edit`));
    await typeInto(find(root, "stub-editor")!, "Corrected: the fee is 90. Thanks!");
    await press(find(root, `draft:${base.id}-save`));
    await flush();
    assert.equal(now.text, "Corrected: the fee is 90. Thanks!");
  });
}
