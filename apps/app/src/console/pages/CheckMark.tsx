// The one checkbox drawing of the Console: a 16 px box that fills with the accent and shows a check. The press target around it belongs to the caller.
import { createElement } from "react";
import type { ReactElement } from "react";
import { Platform, View } from "react-native";

export function CheckMark({ checked, quiet = false }: { checked: boolean; quiet?: boolean }): ReactElement {
  const tone = (quiet ? "var(--ink-3)" : "var(--accent)") as string;
  return (
    <View
      style={{
        width: 16,
        height: 16,
        borderWidth: 1,
        borderColor: (checked ? tone : "var(--line-2)") as string,
        backgroundColor: (checked ? tone : "transparent") as string,
        borderRadius: 4,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {checked && Platform.OS === "web"
        ? createElement(
            "svg",
            { width: 10, height: 10, viewBox: "0 0 16 16", "aria-hidden": true },
            createElement("path", {
              d: "M3 8.5l3 3 7-7",
              fill: "none",
              stroke: "#fff",
              strokeWidth: 2.2,
              strokeLinecap: "round",
              strokeLinejoin: "round",
            }),
          )
        : null}
    </View>
  );
}
