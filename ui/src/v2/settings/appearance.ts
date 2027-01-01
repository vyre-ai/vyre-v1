// Appearance in Settings: light or dark, text size, row spacing and less movement. Each person has their own.
// The app paints and keeps the choice (the same setting the menu under your picture writes); this part says which was pressed.
import { isPhoneWidth } from "../../SidePane/layout.ts";
import type { Dyn } from "./dyn.ts";
import { shortcutList } from "./shortcuts.ts";

interface Look { mode: "device" | "light" | "dark"; text: number; density: "comfortable" | "compact"; rm: boolean }

const MIN = 85, MAX = 130, STEP = 5;

function looked(got: Dyn): Look {
  const v = (got?.row?.value ?? {}) as Partial<Look>;
  return {
    mode: v.mode === "light" || v.mode === "dark" ? v.mode : "device",
    text: typeof v.text === "number" ? Math.min(MAX, Math.max(MIN, v.text)) : 100,
    density: v.density === "compact" ? "compact" : "comfortable",
    rm: v.rm === true,
  };
}

/** `c` carries what the page reads and draws with (settings.ts). `tell` hands a choice to the app. */
export function makeAppearance(c: Dyn) {
  const { ask, tell, redraw, L, pw } = c;
  let look: Look | null = null, read = false;

  async function load(): Promise<void> {
    const got = await ask("settings.look");
    look = got ? looked(got) : null;
    read = true;
    redraw();
  }

  const choice = (words: string, name: string, id: string, on: boolean): string => pw(words, name, `data-id="${id}" aria-pressed="${on}"`, on ? "on" : "q");

  /** A phone has no keyboard to speak of, so it is not shown the keys. */
  function keys(): string {
    const w = globalThis as Dyn;
    return isPhoneWidth(w.innerWidth || 0) ? "" : L("Keyboard shortcuts:") + shortcutList(w.navigator?.platform ?? "");
  }

  function html(): string {
    if (!read) return L("Reading your choices.", "g");
    const k = look;
    if (!k) return L("Your choices could not be loaded.") + L(pw("Try again", "ap-retry"));
    const colours = ([["device", "Like this computer"], ["light", "Light"], ["dark", "Dark"]] as const).map(([id, words]) => choice(words, "ap-mode", id, k.mode === id)).join(", ");
    const smaller = k.text > MIN ? pw("Smaller", "ap-text", `data-id="-${STEP}"`, "q") : "";
    const larger = k.text < MAX ? pw("Larger", "ap-text", `data-id="${STEP}"`, "q") : "";
    return L(`Colours: ${colours}.`) +
      L(`Text size: ${k.text}%. ${smaller} ${larger}`) +
      L(`Rows: ${choice("Roomy", "ap-rows", "comfortable", k.density === "comfortable")}, ${choice("Compact", "ap-rows", "compact", k.density === "compact")}.`) +
      L(`Movement: ${choice("Normal", "ap-move", "normal", !k.rm)}, ${choice("Less", "ap-move", "less", k.rm)}.`) +
      L("These are yours alone and follow you to your other devices.", "g") +
      keys();
  }

  /** A press on a thing of this part (data-a starts "ap-", given without it). */
  function press(name: string, id: string): void {
    if (name === "retry") { read = false; void load(); redraw(); return; }
    if (!look) return;
    if (name === "mode" && (id === "device" || id === "light" || id === "dark")) {
      look.mode = id;
      tell({ type: "look-mode", mode: id });
    } else {
      const change: Partial<Look> | null =
        name === "text" ? { text: Math.min(MAX, Math.max(MIN, look.text + Number(id))) }
        : name === "rows" ? { density: id === "compact" ? "compact" : "comfortable" }
        : name === "move" ? { rm: id === "less" }
        : null;
      if (!change) return;
      Object.assign(look, change);
      tell({ type: "look", change });
    }
    redraw();
  }

  return { load, html, press };
}
