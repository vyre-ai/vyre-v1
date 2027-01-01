// Every SettingDef of the registry in one row: `SettingControl` draws the right control for the value (a switch, a choice, a number, a field or hours) and saves
// as it is made through settings.set, which returns the previous value so Undo is one more call. A change the Space's floor refuses says so in a sentence and the control goes back.
import type { ReactElement } from "react";
import { View } from "react-native";
import { LongText } from "./LongText.tsx";
import { AgentPick } from "./AgentPick.tsx";
import { ZonePicker } from "../../../../../ui/src/ZonePicker/index.tsx";
import { deviceZone, validZone, zoneCity } from "../../../../../lib/zones.ts";
import { refreshZones } from "../../shell/zones/ZonesHost.tsx";
import { useSaved } from "./saved.tsx";
import { useSettingsData } from "./data.tsx";
import { controlFor, hoursSummary, labelOf, rowHelp, rowLabel, splitList, summaryOf, timeIn } from "./model.ts";
import type { Hours, SettingRow } from "./model.ts";
import { Choice, TextBox, SettingsRow, SmallButton, Stepper, Switch, Value } from "./ui.tsx";

export const HOURS_PRESETS: readonly { id: string; label: string; value: Hours }[] = [
  { id: "wk95", label: "Mon to Fri, 9:00 AM to 5:30 PM", value: { days: [1, 2, 3, 4, 5], from: "09:00", to: "17:30" } },
  { id: "wk84", label: "Mon to Fri, 8:00 AM to 4:00 PM", value: { days: [1, 2, 3, 4, 5], from: "08:00", to: "16:00" } },
  {
    id: "wk106",
    label: "Mon to Fri, 10:00 AM to 6:00 PM",
    value: { days: [1, 2, 3, 4, 5], from: "10:00", to: "18:00" },
  },
  { id: "mt", label: "Mon to Thu, 9:00 AM to 5:00 PM", value: { days: [1, 2, 3, 4], from: "09:00", to: "17:00" } },
  {
    id: "all",
    label: "Every day, 9:00 AM to 5:00 PM",
    value: { days: [0, 1, 2, 3, 4, 5, 6], from: "09:00", to: "17:00" },
  },
];

/** Save one change: the new value goes through settings.set, then the line says Saved with Undo (which puts the previous value back). */
export function useChange(): (row: SettingRow, value: unknown, say?: string) => Promise<void> {
  const data = useSettingsData();
  const saved = useSaved();
  return async (row, value, say) => {
    try {
      const out = (await data.call("settings.set", { key: row.key, value })) as { previous?: unknown };
      saved.saved(
        say ?? "Saved",
        out.previous === undefined
          ? undefined
          : async () => {
              await data.call("settings.set", { key: row.key, value: out.previous });
              saved.saved("Put back");
            },
      );
    } catch (e) {
      saved.failed(e instanceof Error ? e.message : "That did not save.");
    }
  };
}

export function SettingControl({ row }: { row: SettingRow }): ReactElement {
  const change = useChange();
  const data = useSettingsData();
  const c = controlFor(row);
  const v = row.value;
  const label = rowLabel(row);
  switch (c.kind) {
    case "switch":
      return <Switch on={v === true} label={label} testID={`ctl-${row.key}`} onChange={(n) => void change(row, n)} />;
    case "choice":
      return (
        <Choice
          value={String(v)}
          options={c.options}
          label={label}
          testID={`ctl-${row.key}`}
          onChange={(n) => void change(row, n)}
        />
      );
    case "number":
      return (
        <Stepper
          value={typeof v === "number" ? v : 0}
          {...(c.min !== undefined ? { min: c.min } : {})}
          {...(c.max !== undefined ? { max: c.max } : {})}
          step={c.step}
          label={label}
          testID={`ctl-${row.key}`}
          onChange={(n) => void change(row, n)}
        />
      );
    case "text":
      return (
        <TextBox
          value={typeof v === "string" ? v : ""}
          label={label}
          testID={`ctl-${row.key}`}
          {...(c.pattern ? { pattern: c.pattern } : {})}
          {...(EMPTY_WORDS[row.key] ? { placeholder: EMPTY_WORDS[row.key]! } : {})}
          mono={c.mono === true}
          onCommit={(n) => void change(row, n)}
        />
      );
    case "hours":
      return <HoursControl row={row} />;
    case "zone": {
      const here = deviceZone();
      const set = (zone: string): void => {
        void change(row, zone).then(() => refreshZones());
      };
      return (
        <ZonePicker
          now={data.clock().now}
          value={typeof v === "string" && validZone(v) ? v : here}
          label={label}
          testID={`ctl-${row.key}`}
          onChange={set}
          extra={{ label: "Use this computer's time zone", onSelect: () => set(here) }}
        />
      );
    }
    case "list":
      return (
        <TextBox
          value={Array.isArray(v) ? v.join(", ") : ""}
          label={label}
          width={240}
          testID={`ctl-${row.key}`}
          onCommit={(n) => void change(row, splitList(n))}
        />
      );
    case "agent":
      return <AgentPick value={typeof v === "string" ? v : ""} label={label} testID={`ctl-${row.key}`} onChange={(n) => void change(row, n)} />;
    case "long":
      return <LongText value={typeof v === "string" ? v : ""} label={label} testID={`ctl-${row.key}`} onCommit={(n) => void change(row, n)} />;
    default:
      return <Value text={summaryOf(v)} testID={`ctl-${row.key}`} />;
  }
}

/** What an empty optional text row says in its box, as Handle and Title do: a box with nothing in it and nothing to say is unfinished. */
export const EMPTY_WORDS: Readonly<Record<string, string>> = {
  "profile.pronouns": "Add pronouns",
  "profile.public_phone": "Add a number",
};

function HoursControl({ row }: { row: SettingRow }): ReactElement {
  const change = useChange();
  const cur = row.value as Hours | null;
  const match = HOURS_PRESETS.find(
    (p) =>
      JSON.stringify(p.value.days) === JSON.stringify(cur?.days) &&
      p.value.from === cur?.from &&
      p.value.to === cur?.to,
  );
  const options: { value: string; label: string }[] = [];
  for (const p of HOURS_PRESETS) options.push({ value: p.id, label: p.label });
  if (!match) options.unshift({ value: "current", label: hoursSummary(cur) });
  return (
    <Choice
      value={match?.id ?? "current"}
      options={options}
      label={row.title}
      testID={`ctl-${row.key}`}
      onChange={(id) => {
        const p = HOURS_PRESETS.find((x) => x.id === id);
        if (p) void change(row, { ...p.value, tz: cur?.tz ?? "UTC" });
      }}
    />
  );
}

/** What a row says under its label: where the value comes from, or the floor the Space set. Nothing when the row says it all. */
export function subOf(row: SettingRow): string | undefined {
  if (row.floorable && row.floor !== undefined && row.floor !== null)
    return `Your Space asks for at least ${summaryOf(row.floor)}`;
  if (row.source === "space") return "Set by your Space";
  return undefined;
}

/** One row for one setting, with its reset when it differs from the default. */
export function SettingRowFor({
  row,
  first,
  found = false,
}: {
  row: SettingRow;
  first: boolean;
  found?: boolean;
}): ReactElement {
  const data = useSettingsData();
  const saved = useSaved();
  const c = controlFor(row);
  // a time zone has no "reset": the line under it says what this computer is, and one button uses it
  const changed =
    row.key !== "profile.timezone" &&
    row.source === "person" &&
    JSON.stringify(row.value) !== JSON.stringify(row.default);
  const change = useChange();
  const device = deviceZone();
  const zoneRow = row.key === "profile.timezone" && typeof row.value === "string";
  const differs = zoneRow && row.value !== device;
  const reset = async (): Promise<void> => {
    const before = row.value;
    try {
      await data.call("settings.reset", { key: row.key });
      saved.saved("Back to the default", async () => {
        await data.call("settings.set", { key: row.key, value: before });
        saved.saved("Put back");
      });
    } catch (e) {
      saved.failed(e instanceof Error ? e.message : "That did not reset.");
    }
  };
  const sub = zoneRow
    ? `It is ${timeIn(data.clock().now, row.value as string)} for you now. ${differs ? `This computer is in ${zoneCity(device)}.` : "Matches this computer."}`
    : subOf(row);
  if (c.kind === "long")
    return (
      <View>
        <SettingsRow
          id={row.key}
          label={rowLabel(row)}
          first={first}
          found={found}
          {...(rowHelp(row) ? { help: rowHelp(row)! } : {})}
          {...(changed ? { control: <SmallButton label="Back to the original" testID={`reset-${row.key}`} onPress={() => void reset()} /> } : {})}
        />
        <View style={{ paddingHorizontal: 16, paddingBottom: 14 }}>
          <SettingControl row={row} />
        </View>
      </View>
    );
  return (
    <SettingsRow
      id={row.key}
      label={rowLabel(row)}
      first={first}
      found={found}
      inline={c.kind === "switch"}
      {...(sub ? { sub } : {})}
      {...(rowHelp(row) ? { help: rowHelp(row)! } : {})}
      control={
        zoneRow ? (
          <View style={{ alignItems: "flex-end", gap: 8, maxWidth: "100%" }}>
            <SettingControl row={row} />
            {differs ? (
              <SmallButton
                label="Use this computer's time zone"
                testID="use-device-zone"
                onPress={() => void change(row, device).then(() => refreshZones())}
              />
            ) : null}
          </View>
        ) : (
          <>
            {changed ? <SmallButton label="Reset" testID={`reset-${row.key}`} onPress={() => void reset()} /> : null}
            <SettingControl row={row} />
          </>
        )
      }
    />
  );
}

export { labelOf };
