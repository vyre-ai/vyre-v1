// The harness page's script: mounts the Work surface on the sample provider, as the prototype's test page did from the address hash.
// window.__boot({ view, id, theme, start }) mounts fresh (a new sample, a new clock); window.__log holds what the surface told the shell.
import { mount } from "../index.ts";
import { createSample } from "../sample.ts";
import type { SampleState } from "../sample.ts";
import type { Surface } from "../../surface.ts";
import { maps, workClient } from "../live.ts";
import type { Clock } from "../../clock.ts";
import type { SocketLike } from "../../provider/types.ts";
import { createLiveProvider } from "../../provider/live.ts";
import { createSampleProvider } from "../../provider/sample.ts";

interface BootOpts {
  view?: string;
  id?: string;
  theme?: "light" | "dark";
  start?: string[];
  width?: number;
  /** data that carries markup, to prove it is set as text */
  evil?: boolean;
}
declare global {
  interface Window {
    __boot(o?: BootOpts): void;
    __log: Array<{ kind: "action" | "open"; value: unknown }>;
    __calls(): Array<{ kind: string; name: string; input: unknown }>;
    /** Mount on the live provider; the capability client is the test's own (`__call`, exposed by the test; `__fire` tells the surface something changed). */
    __bootLive(o: { id: string; theme?: "light" | "dark"; me?: string }): void;
    __call(cap: string, input: unknown): Promise<unknown>;
    __fire?: () => void;
  }
}

/** The real time, for the harness page (a test of a stream needs real reconnects). */
const realClock: Clock = {
  now: () => Date.now(),
  later: (ms, fn) => {
    const t = setTimeout(fn, ms);
    return () => clearTimeout(t);
  },
};

let cur: { s: Surface; sample: SampleState; calls: () => Array<{ kind: string; name: string; input: unknown }>; stop(): void } | null = null;

window.__log = [];
window.__boot = (o = {}) => {
  if (cur) {
    cur.stop();
    cur.s.unmount();
    cur.sample.dispose();
  }
  window.__log = [];
  const theme = o.theme ?? "light";
  document.documentElement.dataset["theme"] = theme;
  if ((o.start ?? []).includes("still")) document.documentElement.setAttribute("data-vf-still", "");
  else document.documentElement.removeAttribute("data-vf-still");
  const old = document.getElementById("host");
  if (old) old.remove();
  const host = document.createElement("div");
  host.id = "host";
  if (o.width) host.style.width = o.width + "px";
  document.body.appendChild(host);
  const sample = createSample();
  if (o.evil) {
    const orig = sample.set["work.state"] as (i: unknown, h: { invalidate(): void }) => Promise<{ tabs: Array<{ title: string; line: { text: string } | null }> }>;
    sample.set["work.state"] = async (i: unknown, h: { invalidate(): void }) => {
      const s = await orig(i, h);
      s.tabs[0]!.title = '<svg onload="window.__pwn=1">';
      s.tabs[0]!.line = { ...(s.tabs[0]!.line as object), text: '<b id=pwn>x</b>' } as never;
      return s;
    };
  }
  const data = createSampleProvider(sample.set);
  const s = mount(host, {
    view: o.view ?? "work",
    id: o.id ?? "calls",
    theme,
    start: o.start ?? [],
    data,
    now: realClock.now,
    later: realClock.later,
    onAction: (a) => window.__log.push({ kind: "action", value: a }),
    onOpen: (t) => void window.__log.push({ kind: "open", value: t }),
  });
  // the sample's clock: it moves 100 ms each 100 ms, unless the picture is asked to stand still (the prototype's `still`)
  const clock = (o.start ?? []).includes("still") ? undefined : setInterval(() => void data.act("work.sample.tick", { ms: 100 }), 100);
  cur = { s, sample, calls: () => data.calls(), stop: () => clearInterval(clock) };
};
window.__calls = () => (cur ? cur.calls() : []);
const listeners = new Set<() => void>();
const changes = { subscribe: (l: () => void) => (listeners.add(l), () => void listeners.delete(l)) };
/** One call to the test Space. An error loses its code on the way out of the test, so a refusal comes as an answer and is thrown here. */
const asked = async (cap: string, input: unknown): Promise<unknown> => {
  const r = await window.__call(cap, input);
  const no = (r as { refusal?: { code: string; message: string } } | null)?.refusal;
  if (no) throw Object.assign(new Error(no.message), { code: no.code });
  return r;
};

window.__bootLive = (o) => {
  if (cur) {
    cur.stop();
    cur.s.unmount();
    cur.sample.dispose();
    cur = null;
  }
  window.__log = [];
  const theme = o.theme ?? "light";
  document.documentElement.dataset["theme"] = theme;
  document.getElementById("host")?.remove();
  const host = document.createElement("div");
  host.id = "host";
  document.body.appendChild(host);
  window.__fire = () => listeners.forEach((l) => l());
  // one runtime for every live mount of this page, as in the app, where it outlives the surface
  const client = workClient({ call: asked, changes }, o.me ? { me: o.me } : {});
  const sample = createSample();
  const s = mount(host, {
    view: "work",
    id: o.id,
    theme,
    start: [],
    data: createLiveProvider({ call: client.call, ...(client.changes ? { changes: client.changes } : {}), baseUrl: location.origin, socket: (u) => new WebSocket(u) as unknown as SocketLike }, maps, realClock),
    now: realClock.now,
    later: realClock.later,
    onAction: (a) => window.__log.push({ kind: "action", value: a }),
    onOpen: (t) => void window.__log.push({ kind: "open", value: t }),
  });
  cur = { s, sample, calls: () => [], stop: () => undefined };
};
