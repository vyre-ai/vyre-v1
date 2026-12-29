// The answered card of an agent you said yes to: the one line, with Open, so the person can give the new agent its job from where they made it.
import { useEffect, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { CardDone } from "../../../../../../ui/src/Card/index.tsx";
import type { ConversationData } from "./data.tsx";

const key = (name: string): string => name.trim().replace(/\s+/g, " ").toLowerCase();

export function MadeAgentDone({ name, data, onOpen, text, glyph, testID }: { name: string; data: Pick<ConversationData, "call">; onOpen: (agentId: string) => void; text: string; glyph: ReactNode; testID: string }): ReactElement {
  const [found, setFound] = useState<{ agentId: string; name: string } | null>(null);
  useEffect(() => {
    let on = true;
    // the agent is made just after the yes: asked again when it is not there yet
    const look = (tries: number): void => {
      void Promise.resolve(data.call("agents.list", { limit: 200 })).then(
        (r) => {
          const a = (r as { agents: { agentId: string; name: string }[] }).agents.find((x) => key(x.name) === key(name));
          if (!on) return;
          if (a) setFound(a);
          else if (tries > 0) timer = setTimeout(() => look(tries - 1), 1500);
        },
        () => undefined, // the line still says what was answered; Team lists the agent
      );
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    look(4);
    return () => {
      on = false;
      clearTimeout(timer);
    };
  }, [data, name]);
  return <CardDone testID={testID} text={text} glyph={glyph} {...(found ? { open: { label: `Open ${found.name}`, onPress: () => onOpen(found.agentId), testID: `${testID}-open` } } : {})} />;
}
