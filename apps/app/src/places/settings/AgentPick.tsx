// A setting whose value is one of the person's agents, or none: the built-in one. The list is asked for when the row shows.
import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { useSettingsData } from "./data.tsx";
import { Choice } from "./ui.tsx";
import type { CapMap } from "../../../../../generated/types.ts";

type Agents = CapMap["agents.list"]["out"];

export function AgentPick({ value, label, testID, onChange }: { value: string; label: string; testID: string; onChange(v: string): void }): ReactElement {
  const data = useSettingsData();
  const [agents, setAgents] = useState<Agents["agents"]>([]);
  useEffect(() => {
    let live = true;
    // an unreadable list leaves the built-in choice, which always works
    data.call("agents.list", {}).then(
      (out) => live && setAgents((out as Agents).agents ?? []),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [data.space.id]);
  const options = [{ value: "", label: "Built-in reviewer" }, ...agents.map((a) => ({ value: a.agentId, label: a.name }))];
  // a chosen agent that is gone reads as such, never as its id
  if (value !== "" && !agents.some((a) => a.agentId === value)) options.push({ value, label: "An agent that is gone" });
  return <Choice value={value} options={options} label={label} testID={testID} onChange={onChange} />;
}
