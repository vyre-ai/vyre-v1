// "Not done": what your agents left undone in a chat on Never ask, last in Needs you and only when there is something. Nothing waits here and nothing can be allowed here: a press opens the chat
// it happened in, and a line can be taken off the list. The words may come from a stranger, so they are only text, and the line says so.
import type { ReactElement } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Row } from "../../../../../../ui/src/Row/index.tsx";
import { menuTrigger } from "../../../../../../ui/src/Menu/index.tsx";
import type { useMenu } from "../../../../../../ui/src/Menu/index.tsx";
import type { CapMap } from "../../../../../../generated/types.ts";
import { useLoad } from "../../../load/useLoad.ts";
import { useNeedsData } from "./data.tsx";
import type { NeedsYouData } from "./data.tsx";
import { arrivedLabel } from "./model.ts";
import type { Clock } from "./model.ts";
import { Face } from "./parts.tsx";

type LeftOut = CapMap["gate.left.list"]["out"];
export type UndoneLine = LeftOut["lines"][number];
/** One line of the list, ready to draw. */
export interface UndoneRow {
  key: string;
  row: ReactElement;
}

const LIMIT = 500;
const KEPT = { refused: "A step", answer: "A question for later", command: "A command for later" } as const;

/** What it was: the agent's words, or what kind of thing it was when there are none. */
export const undoneTitle = (l: UndoneLine): string => l.words ?? KEPT[l.what];

/** Who, why not, and how often. */
export function undoneNote(l: UndoneLine, who: string): string {
  const why = l.why ?? (l.what === "refused" ? "Not allowed" : l.words === undefined ? undefined : KEPT[l.what]);
  return [who, why, l.times > 1 ? `${l.times} times` : undefined].filter((x) => x !== undefined).join(" \u00b7 ");
}

/** The lines of the list. A list that could not be read says so in one line, and the requests above it stay. */
export function useNotDone(
  clock: Clock,
  menu: ReturnType<typeof useMenu>,
  say: (text: string) => void,
): readonly UndoneRow[] {
  const data = useNeedsData();
  const q = useLoad<LeftOut>({ cap: "gate.left.list", input: { limit: LIMIT } });
  if (q.state === "failed")
    return [{ key: "undone:failed", row: <Row id="undone-failed" title="This list could not be loaded" /> }];
  if (q.state !== "ready") return [];
  const lines = q.data.lines;
  const clear = async (ids: string[]): Promise<void> => {
    try {
      await data.call("gate.left.clear", { ids });
    } catch {
      say("That did not work. The list is as it was.");
    }
  };
  return lines.map((l) => ({
    key: `undone:${l.id}`,
    row: <NotDoneRow line={l} data={data} clock={clock} menu={menu} onClear={clear} all={lines} />,
  }));
}

function NotDoneRow({
  line,
  data,
  clock,
  menu,
  onClear,
  all,
}: {
  line: UndoneLine;
  data: NeedsYouData;
  clock: Clock;
  menu: ReturnType<typeof useMenu>;
  onClear: (ids: string[]) => Promise<void>;
  all: readonly UndoneLine[];
}): ReactElement {
  const who = data.nameOf(line.agentId);
  const title = undoneTitle(line);
  const open = (): void => data.nav.openSource("thread", line.threadId);
  return (
    <View
      {...menuTrigger((x, y) =>
        menu.show(
          [
            { label: "Open Chat", onSelect: open },
            { separator: true },
            { label: "Remove", onSelect: () => void onClear([line.id]) },
            { label: "Remove All", onSelect: () => void onClear(all.map((l) => l.id)) },
          ],
          x,
          y,
          "context",
          { label: title },
        ),
      )}
    >
      <Row
        id={`undone-${line.id}`}
        title={title}
        note={undoneNote(line, who)}
        {...(line.fromOutside ? { noteLead: "Read outside words", noteLeadTone: "warning" as const } : {})}
        onPress={open}
        leading={
          <View style={{ marginRight: 10 }}>
            <Face name={who} seedId={line.agentId} size={26} />
          </View>
        }
        trailing={<Text style={st.time}>{arrivedLabel(line.at, clock)}</Text>}
      />
    </View>
  );
}

const st = StyleSheet.create({ time: { fontSize: 11, color: "var(--ink-3)" as string } });
