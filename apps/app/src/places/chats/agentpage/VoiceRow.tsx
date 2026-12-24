// The voice an agent speaks with in huddles (design 23): one row in Settings, beside its model. Picked from a menu where you press; automatic until then.
import { Pressable, StyleSheet, Text } from "react-native";
import type { ReactElement } from "react";
import { SPEECH_VOICES } from "../../../../../../lib/speech.ts";
import { useMenu } from "../../../../../../ui/src/Menu/index.tsx";
import { menuAt } from "./AccountsRows.tsx";
import { Icon } from "../rightpane/parts.tsx";
import type { Entry } from "../rightpane/parts.tsx";
import { saveVoice } from "./actions.ts";
import type { PageDeps } from "./actions.ts";
import type { AgentRow } from "./model.ts";

export function useVoiceRow({ agent, deps, canEdit }: { agent: AgentRow; deps: PageDeps; canEdit: boolean }): { entry: Entry; element: ReactElement | null } {
  const menu = useMenu();
  const now = agent.voice ?? "";
  const choices = [{ id: "", name: "Automatic" }, ...SPEECH_VOICES];
  const name = choices.find((v) => v.id === now)?.name ?? "Automatic";
  const entry: Entry = {
    key: "m-voice",
    type: "row",
    title: "Voice",
    note: canEdit ? "How it sounds in a huddle" : `How it sounds in a huddle: ${name}`,
    testID: "setting-voice",
    ...(canEdit
      ? {
          onPress: () => undefined,
          trailing: (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Voice: ${name}. Change`}
              testID="pick-voice"
              onPress={(e) => {
                const { x, y } = menuAt(e);
                menu.show(
                  choices.map((v) => ({ label: v.name, checked: v.id === now, onSelect: () => void (v.id === now ? undefined : saveVoice(deps, agent.agentId, v.id, now)) })),
                  x,
                  y,
                  "other",
                );
              }}
              style={st.pick}
            >
              <Text numberOfLines={1} style={st.pickText}>
                {name}
              </Text>
              <Icon name="chev" size={12} />
            </Pressable>
          ),
        }
      : {}),
  };
  return { entry, element: menu.element };
}

const st = StyleSheet.create({
  pick: { flexDirection: "row", alignItems: "center", gap: 6, maxWidth: 220, minHeight: 26, paddingHorizontal: 10, borderRadius: 7, borderWidth: 1, borderColor: "var(--line)" as string },
  pickText: { fontSize: 12.5, color: "var(--ink-2)" as string, flexShrink: 1 },
});
