// Light, dark or like the computer: the three choices of the menu under the person's picture, on a computer and on a phone. The app marks the chosen one on the page (data-look) and does the choosing;
// a menu only says which was pressed (the action "look-mode").
export type LookSign = "light" | "dark" | "device";

export const LOOK_SIGNS: readonly { mode: LookSign; label: string }[] = [
  { mode: "light", label: "Light" },
  { mode: "dark", label: "Dark" },
  { mode: "device", label: "Like the computer" },
];

export function lookNow(): LookSign {
  const v = (globalThis as { document?: { documentElement?: { getAttribute?(n: string): string | null } } }).document?.documentElement?.getAttribute?.("data-look");
  return v === "light" || v === "dark" ? v : "device";
}
