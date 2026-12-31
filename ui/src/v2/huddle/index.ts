// The Huddle surface: the live call band (mute, bring in, voices, leave), what a call left behind, voices, the ring, the plan, a transcript, past calls and the phone.
// Ported from prototypes/next-huddle (VyreHuddle). mount draws what model.ts says and turns presses into calls on it. No state outside the closure (surface rule 3).
import type { Surface, SurfaceCtx } from "../surface.ts";
import type { StreamLike } from "../../../../lib/huddle-mesh.ts";
import { createAudioOut, createHuddleMedia } from "./media.ts";
import type { HuddleMedia } from "./media.ts";
import { asView, createModel } from "./model.ts";
import { createEars } from "./ears.ts";
import type { Ears } from "./ears.ts";
import { createReplies } from "./replies.ts";
import { createLine } from "./line.ts";
import { openWebMic } from "../../Composer/talk.ts";
import type { TalkSession } from "../../Composer/talk.ts";

export type { Queries } from "./queries.ts";

export function mount(el: HTMLElement, ctx: SurfaceCtx): Surface {
  const ac = new AbortController();
  const sig = { signal: ac.signal };
  let dead = false;
  let booted = false; // a watched call may answer while the model is still being made
  let live = ctx;
  el.textContent = "";
  const root = document.createElement("div");
  root.className = "v2 v2-huddle";
  root.dataset["theme"] = ctx.theme === "dark" ? "dark" : "light";
  el.appendChild(root);

  let media: HuddleMedia | null = null;
  let ears: Ears | null = null;
  let out: ReturnType<typeof createAudioOut> | null = null;
  let mine = 0; // how loud my own microphone is now
  let replies: ReturnType<typeof createReplies> | null = null;
  let hush: (() => void) | null = null; // stops the agent who is talking
  let listen: (() => void) | null = null; // opens my microphone to the agents, again after a key is added
  const quiet = (): void => { listen = null; ears?.stop(); ears = null; replies?.stop(); replies = null; out = null; mine = 0; media?.leave(); media = null; };
  const model = createModel(
    { data: ctx.data, onAction: (a) => live.onAction(a), onOpen: (t) => live.onOpen(t), later: (fn, ms) => { live.later(ms, fn); }, onMute: (on) => { media?.setMuted(on); ears?.setMuted(on); }, onLeave: quiet, onHush: () => hush?.(), onRejoin: () => void startLive(false), canConnect: ctx.voiceSetup !== undefined, onSaid: (lines) => replies?.see(lines), changed: () => { if (!dead && booted) render(); } },
    { view: ctx.view, id: ctx.id ?? "calls", start: ctx.start },
  );

  let drawn = "";
  function render(): void {
    const top = root.scrollTop;
    const typing = document.activeElement && root.contains(document.activeElement) && (document.activeElement as HTMLElement).matches("input") ? (document.activeElement as HTMLElement).getAttribute("data-fx") !== null || (document.activeElement as HTMLElement).getAttribute("data-zl") !== null : false;
    if (typing) return; // a word being typed is never redrawn from under the person
    const next = model.html();
    if (next === drawn) return; // drawing the same thing again would restart every animation, the newest caption's among them
    drawn = next;
    root.innerHTML = next; // standard-ok: model.html wraps every value from data in esc(), tested in the hostile-input tests
    root.scrollTop = top;
    const fx = root.querySelector("[data-fx]") as HTMLInputElement | null;
    if (fx && model.state.trFix) { fx.focus(); fx.select(); }
    const f = (globalThis as { VyFaces?: { scan?: (r: HTMLElement) => void } }).VyFaces;
    if (f && f.scan) f.scan(root);
  }

  root.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest("[data-ha]") as HTMLElement | null;
    if (!b) { if (model.state.bring && !(e.target as HTMLElement).closest(".hd-menu")) void model.press("bringtoggle", {}); return; }
    if (b.dataset["ha"] === "connect") { void connect(); return; }
    void model.press(b.dataset["ha"] ?? "", { ...b.dataset } as Record<string, string>);
  }, sig);
  const connect = async (): Promise<void> => {
    const g = model.state.gate;
    // agents speak only with the company key: whoever may add it is taken straight there
    if (!(await live.voiceSetup?.(g && !g.speaks && g.mayManage ? "space" : undefined)) || dead) return;
    if (g) { model.state.gate = null; void startLive(false); return; } // checked again before any room is made
    model.state.voiceless = null;
    render();
    listen?.();
  };
  root.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.matches("[data-fx]")) model.type("fx", t.value);
    else if (t.matches("[data-zl]")) model.type("zl", t.value);
  }, sig);
  root.addEventListener("keydown", (e) => {
    const t = e.target as HTMLInputElement;
    if (e.key === "Enter" && t.matches && t.matches("[data-fx]")) { e.preventDefault(); void model.press("fxok", {}); }
    else if (e.key === "Enter" && t.matches && t.matches("[data-zl]")) { e.preventDefault(); void model.press("zoomlink", {}); }
    else if (e.key === "Escape" && t.matches && t.matches("[data-fx]")) void model.press("fxno", {});
  }, sig);

  let ro: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") { ro = new ResizeObserver(() => model.setWidth(root.clientWidth || el.clientWidth)); ro.observe(el); }

  booted = true;
  if (asView(ctx.view) === "voice") live.onAction({ type: "title", title: "Voice" });
  render();
  const line = createLine(root, {
    floor: ".hd-faces",
    grow: 1.22,
    still: matchMedia("(prefers-reduced-motion: reduce)").matches,
    // the floor says who speaks; my own microphone says it for me before the server does
    heard: () => {
      const c = model.state.call;
      if (!c) return { who: null, level: 0 };
      const me = c.cast.find((m) => m.role === "You")?.id ?? null;
      const who = c.speaking ?? (me && !c.muted && mine > 0.06 ? me : null);
      const agent = c.cast.some((m) => m.id === who && m.agent);
      // somebody else's microphone is not measured here: the line moves at a talking level
      const level = who === me ? mine || 0.6 : agent ? (out?.level() || 0.6) : 0.6;
      // in voice only the agent stands there: my own voice moves its line, in ink
      if (who === me && model.state.view === "voice") return { who: c.cast.find((m) => m.agent)?.id ?? null, level, ink: true };
      return { who, level };
    },
  });
  // a real huddle: join it, then open the microphone and the mesh. A sample answers without a room and none of this runs.
  // pressing Huddle opens the window with the view "huddle"; a reload brings it back with none, or the frame's "home"
  const startLive = async (again = ctx.view !== "huddle" && ctx.view !== "voice"): Promise<void> => {
    if (!ctx.id || (asView(ctx.view) !== "huddle" && asView(ctx.view) !== "voice") || (ctx.start ?? []).length > 0 || typeof RTCPeerConnection === "undefined") return;
    const room = await model.joinLive(again);
    if (!room || dead) return;
    const sink = document.createElement("div");
    sink.hidden = true;
    el.appendChild(sink); // outside the drawing: a redraw must not take the other people's sound with it
    const audio = createAudioOut(new AudioContext({ sampleRate: 16000 }) as never, (at) => {
      const said = replies?.current();
      if (said) { model.state.cut = { id: said, ...at }; render(); }
    });
    out = audio;
    const id = room.huddleId;
    const tell = (a: string, input: unknown): Promise<unknown> => ctx.data.act(a, input).catch((e: unknown) => { const why = (e as { sentence?: unknown }).sentence; if (typeof why === "string") { model.state.note = why; render(); } });
    replies = createReplies({ read: (messageId) => ctx.data.act("huddle.read", { id, messageId }), playing: () => audio.playing(), later: (ms, fn) => live.later(ms, fn) });
    replies.see(model.state.lines);
    media = createHuddleMedia({
      data: ctx.data, me: model.state.me,
      mic: async () => (navigator.mediaDevices ? ((await navigator.mediaDevices.getUserMedia({ audio: true })) as unknown as StreamLike) : null),
      newPeer: () => new RTCPeerConnection({ iceServers: (model.state.ice?.servers ?? []) as RTCIceServer[] }) as never,
      later: (ms, fn) => live.later(ms, fn),
      audio,
      attach: (_who, s) => { const a = document.createElement("audio"); a.autoplay = true; a.srcObject = s as unknown as MediaStream; sink.appendChild(a); return () => a.remove(); },
      onRoster: (h) => model.setRoster(h),
      ice: model.state.ice,
      onIce: (ice) => { model.state.ice = ice; },
      onError: (what) => { if (what === "microphone") { model.state.note = "Vyre can not use your microphone. Allow it in your settings, then leave and join again."; render(); } },
    });
    // the microphone question stays open as long as the person leaves it: the seat is kept meanwhile and the screen says what it waits for
    const here = media;
    const ask = "Allow the microphone to talk. Vyre is waiting for your answer.";
    let opened = false;
    live.later(6000, () => { if (!opened && !dead && media === here) { model.state.note = ask; render(); } });
    const starting = media.start(room);
    // a closed tab sends no goodbye: the server takes out a page that stops saying it is here
    let missed = 0;
    const lost = "Vyre can not be reached. You may be taken out of this huddle.";
    const miss = (): void => { if (++missed === 3 && media === here) { model.state.note = lost; render(); } };
    const beat = (): void => {
      if (dead || media !== here) return;
      // one missed is made up by the next; three in a row is a minute, and the server lets a silent seat go soon after
      void ctx.data.act("huddle.beat", { id }).then(
        () => { missed = 0; if (model.state.note === lost) { model.state.note = null; render(); } },
        // refused or unreachable: ask what stands. A seat that is gone ends the call; no answer at all counts as a miss
        () => model.stillIn().then((still) => { if (still) miss(); }, miss),
      );
      live.later(20_000, beat);
    };
    beat();
    await starting;
    opened = true;
    if (dead || media !== here) return;
    if (model.state.note === ask) { model.state.note = null; render(); }
    hush = (): void => {
      if (audio.playing() === 0) return;
      const who = model.state.call?.cast.find((m) => m.agent && m.id === model.state.call?.speaking)?.id;
      audio.cut(who ?? "");
      void tell("huddle.speaking", { id, on: true }).then(() => tell("huddle.speaking", { id, on: false }));
    };
    const socket = ctx.speechSocket;
    if (!socket) return;
    listen = (): void => {
    ears?.stop();
    ears = createEars({
      needsKey: () => { model.state.voiceless = { connect: live.voiceSetup !== undefined }; render(); },
      session: async () => (await ctx.data.act("huddle.listen", undefined)) as TalkSession & { sessionId?: string },
      openMic: (on) => openWebMic((pcm, level) => { mine = level; on(pcm, level); }),
      openSocket: socket,
      online: () => navigator.onLine !== false,
      now: () => ctx.now(),
      later: (fn, ms) => live.later(ms, fn),
      shell: "web",
      said: (text) => void tell("huddle.heard", { id, text }),
      interrupting: () => {
        const who = model.state.call?.cast.find((m) => m.agent && m.id === model.state.call?.speaking)?.id;
        if (!who && audio.playing() === 0) return;
        audio.cut(who ?? "");
        void tell("huddle.speaking", { id, on: true });
      },
      deaf: (line) => { model.state.note = line; render(); },
      // a session the page could not close is closed and counted by the server's own sweep
      ended: (sessionId) => void tell("huddle.listened", { sessionId }),
    });
    ears.setMuted(model.state.call?.muted === true);
    };
    listen();
  };
  void model.ready.then(() => { if (!dead) { render(); void startLive(); } });

  return {
    update(next) {
      live = { ...live, ...next };
      if (next.theme) root.dataset["theme"] = next.theme === "dark" ? "dark" : "light";
      if (next.view !== undefined) { model.setView(next.view); if (next.view === "voice" || next.view === "huddle") live.onAction({ type: "title", title: next.view === "voice" ? "Voice" : "Huddle" }); }
    },
    say: (text) => model.say(text),
    hint: () => model.hint(),
    unmount() { dead = true; line.stop(); quiet(); ac.abort(); ro?.disconnect(); model.destroy(); el.textContent = ""; },
  };
}
