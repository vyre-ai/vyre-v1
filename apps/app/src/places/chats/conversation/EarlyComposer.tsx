// The message box of a chat that is still opening: it can be typed in at once, and what is typed is the chat's unsent line (drafts.ts), so the real composer opens with it.
import type { ReactElement } from "react";
import { View } from "react-native";
import { DeferredComposer as Composer } from "../../../../../../ui/src/Composer/Deferred.tsx";
import { draftOf, scopeOf, setDraft } from "./drafts.ts";

export interface EarlyDraft {
  /** The thread, or a stand-in such as "pj:<project>" while the thread is not known yet. */
  key: string;
  me: string | undefined;
}

/** What was typed under a stand-in key goes to the thread once it is known, after any line that thread already kept. */
export function moveDraft(from: string, to: string, me: string | undefined): void {
  const scope = scopeOf(me);
  const typed = draftOf(from, scope);
  if (typed === "") return;
  const kept = draftOf(to, scope);
  setDraft(to, kept === "" ? typed : `${kept}\n${typed}`, scope);
  setDraft(from, "", scope);
}

export function EarlyComposer({ draft, style }: { draft: EarlyDraft; style: object }): ReactElement {
  const scope = scopeOf(draft.me);
  const value = draftOf(draft.key, scope);
  return (
    <View style={style}>
      <Composer
        key={draft.key}
        testID="composer-early"
        whoWillAnswer=""
        hideWho
        takesFiles={false}
        placeholder="Message"
        {...(value !== "" ? { value } : {})}
        onChange={(text) => setDraft(draft.key, text, scope)}
        // nothing can be sent yet: the composer gives the line back and says why
        onSubmit={() => Promise.reject(new Error("The chat is still opening."))}
      />
    </View>
  );
}
