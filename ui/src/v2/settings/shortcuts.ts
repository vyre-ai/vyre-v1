// The keys that work in the app, for Appearance. Each line is a key the shell or a room listens for: shell/events.ts and room/index.ts.
export const SHORTCUTS: readonly (readonly [string, readonly string[]])[] = [
  ["Search and do anything", ["Mod K", "/"]],
  ["Go back or forward", ["Mod [", "Mod ]"]],
  ["Open a project by its place in the list", ["Mod 1 to 9"]],
  ["Show all windows", ["M"]],
  ["Fill the screen with this window", ["F"]],
  ["Close what is open", ["Esc"]],
  ["Hide or show the list of threads", ["Mod \\"]],
  ["Find in this chat", ["Mod F"]],
  ["Edit your last message, from an empty box", ["Up"]],
];

/** The list as it is drawn, with this computer\x27s own name for the Command key. */
export function shortcutList(platform: string): string {
  const mod = /Mac|iPhone|iPad/.test(platform) ? "\u2318" : "Ctrl";
  const key = (k: string): string => `<kbd>${k.replace("Mod", mod)}</kbd>`;
  return `<dl class="vs-keys">${SHORTCUTS.map(([say, keys]) => `<div><dt>${say}</dt><dd>${keys.map(key).join(" ")}</dd></div>`).join("")}</dl>`;
}
