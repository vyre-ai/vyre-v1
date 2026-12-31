// Voice, under the AI accounts: whether Talk has a key, and one hidden field that gives it one. The typed value is held here and is never written into the page.
import { esc } from "../esc.ts";
import { keyWhoHtml, whoUnsaid } from "../key-who.ts";
import type { KeyWho, MayShare } from "../key-who.ts";
import type { SurfaceData } from "../surface.ts";

const NAMES: Record<string, string> = { deepgram: "Deepgram", elevenlabs: "ElevenLabs" };

type Named = { id: string; label: string };
export interface VoiceStatus {
  provider: string; source: string; spaceOn: boolean; mayManage: boolean;
  on?: boolean; language?: string; model?: string;
  providers?: { key: string; languages: Named[]; models: Named[] }[];
}

export interface VoiceSection {
  load(): Promise<void>;
  html(icon: string, chev: string): string;
  /** True when the press was one of this section's. */
  press(action: string, value: string | undefined): boolean;
  type(value: string): void;
}

export function createVoice(data: Pick<SurfaceData, "get" | "act">, key: () => string, repaint: () => void, field: () => { value: string; focus(): void } | null): VoiceSection {
  let status: VoiceStatus | null = null;
  let team = false;
  let open = false;
  let typed = "";
  let who: KeyWho | null = null;
  let said = "";
  let picking: "language" | "model" | null = null;
  let dropping = false;

  const may = (): MayShare => ({ ask: team && status?.mayManage === true, unknown: false, spaceKeyId: "" });
  const draw = (): void => {
    repaint();
    const f = field();
    if (f) f.value = typed;
  };
  const say = (why: string): void => {
    said = why;
    draw();
    field()?.focus();
  };

  async function load(): Promise<void> {
    const [s, space] = await Promise.all([data.get("sys.talk").catch(() => null), data.get("session.space").catch(() => null)]);
    const v = s as VoiceStatus | null;
    status = v && typeof v.provider === "string" && NAMES[v.provider] ? v : null;
    team = (space as { kind?: unknown } | null)?.kind === "team";
  }

  function save(): void {
    const f = field();
    if (f) typed = f.value; // only what the person can still see is saved
    if (!typed.trim()) return say("Paste the key first.");
    if (whoUnsaid(may(), who)) return say("Choose who this key is for first.");
    const sent = { provider: status!.provider, key: typed.trim(), idempotencyKey: key() };
    const act = who === "everyone" ? "sys.talk-key-everyone" : "sys.talk-key";
    const kept = { typed, who };
    typed = ""; who = null; said = ""; open = false;
    draw();
    void data.act(act, sent).then(
      () => load().then(draw),
      (e: unknown) => {
        // refused: the field comes back with what was pasted, and the server's own words say what was wrong
        open = true; typed = kept.typed; who = kept.who;
        say((e as { sentence?: string } | null)?.sentence || "The key was not saved. Try again.");
      },
    );
  }

  /** One change to the person's own Talk, then what the server now says. */
  function change(act: "sys.talk-set" | "sys.talk-remove", sent: Record<string, unknown>): void {
    picking = null; dropping = false; said = "";
    void data.act(act, sent).then(
      () => load(),
      (e: unknown) => { said = (e as { sentence?: string } | null)?.sentence || "The change did not save. Try again."; },
    ).then(draw);
  }

  /** On or off, language, model, and removing your own key: drawn only for what the server answers. */
  function own(icon: string, chev: string): string {
    const s = status!;
    const p = s.providers?.find((x) => x.key === s.provider);
    if (typeof s.on !== "boolean" || !p) return "";
    const pick = (which: "language" | "model", title: string, all: Named[]): string => {
      const current = s[which];
      const list = picking === which
        ? `<div class="sy-key">${all.map((x) => `<button type="button" class="v-who-b${x.id === current ? " on" : ""}" aria-pressed="${x.id === current}" data-a="voiceset" data-v="${which}:${esc(x.id)}">${esc(x.label)}</button>`).join("")}</div>`
        : "";
      return `<button class="sy-addrow" data-a="voiceopen" data-v="${which}">${icon}<span class="sy-t"><b>${title}</b><span>${esc(all.find((x) => x.id === current)?.label ?? current)}</span></span><span class="sy-chev">${chev}</span></button>${list}`;
    };
    const drop = s.source !== "own" ? "" : dropping
      ? `<div class="sy-key"><span>Remove your key?</span><button class="sy-quiet pri" data-a="voicedropyes">Remove it</button><button class="sy-quiet plain" data-a="voicedropno">Keep it</button></div>`
      : `<div class="sy-key"><button class="sy-quiet" data-a="voicedrop">Remove my key</button></div>`;
    return `<div class="v-who-row"><span>Talk: the mic in every chat</span><button type="button" class="v-who-sw${s.on ? " on" : ""}" role="switch" aria-checked="${s.on}" data-a="voiceon" aria-label="Talk"><i></i></button></div>${pick("language", "Language", p.languages)}${pick("model", "Voice model", p.models)}${drop}${!open && said ? `<div class="sy-found" role="status">${esc(said)}</div>` : ""}`;
  }

  return {
    load,
    html(icon, chev) {
      if (!status) return "";
      const name = NAMES[status.provider]!;
      const state = status.source === "none" ? "Talk is off. Add a key to talk by voice." : status.on === false ? "Talk is off." : status.source === "space" ? "Talk is on for everyone here." : "Talk is on for you.";
      const pane = open
        ? `<div class="sy-key"><input class="sy-in" type="password" data-in="voicekey" placeholder="Paste a key" value="" spellcheck="false" autocomplete="off"><button class="sy-quiet pri" data-a="voiceadd">Turn on Talk</button><button class="sy-quiet plain" data-a="voicex">Cancel</button></div>${keyWhoHtml(may(), who, "voicewho")}<div class="sy-found" role="status">${esc(said)}</div>`
        : "";
      return `<div class="sy-glab"><span>Voice</span></div><div class="sy-list sy-add"><button class="sy-addrow" data-a="voice">${icon}<span class="sy-t"><b>${name} key</b><span>${state}</span></span><span class="sy-chev">${chev}</span></button>${pane}${own(icon, chev)}</div>`;
    },
    press(action, value) {
      if (action === "voice") { open = !open; said = ""; draw(); if (open) field()?.focus(); }
      else if (action === "voicex") { open = false; typed = ""; who = null; said = ""; draw(); }
      else if (action === "voicewho") { who = value === "everyone" ? "everyone" : "me"; said = ""; draw(); }
      else if (action === "voiceadd") save();
      else if (action === "voiceon") change("sys.talk-set", { on: !status?.on });
      else if (action === "voiceopen") { picking = picking === value ? null : value === "model" ? "model" : "language"; draw(); }
      else if (action === "voiceset" && value) {
        const at = value.indexOf(":");
        change("sys.talk-set", { [value.slice(0, at)]: value.slice(at + 1) });
      } else if (action === "voicedrop" || action === "voicedropno") { dropping = action === "voicedrop"; draw(); }
      else if (action === "voicedropyes") change("sys.talk-remove", {});
      else return false;
      return true;
    },
    type(value) {
      typed = value;
      said = "";
    },
  };
}
