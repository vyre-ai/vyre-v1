// Runs a board's program once. The program is somebody else's code: it is handed the facts and may answer with one text, the picture. It runs in a worker inside a frame that may load, send and open nothing,
// and frame and worker are thrown away after each run. What went wrong is told as one of four fixed words, never in the program's own.
import type { Clock } from "../clock.ts";

export type Why = "error" | "slow" | "big" | "bad";
export const RUN_WITHIN_MS = 4000;
export const PICTURE_MAX = 400_000;

/** The whole worker: h(tag, attributes, ...what is in it) for the program to use, the program, and the one call to its draw. */
export const wholeProgram = (program: string): string =>
  `self.h=(t,a,...k)=>({t,a:a||{},k});\n${program}\n;self.onmessage=(e)=>{self.onmessage=null;postMessage(JSON.stringify(draw(e.data)))};`;

// the worker is a blob of this frame, so it stands under this policy too
const FRAME = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; worker-src blob:; webrtc 'block'"></head><body><script>
onmessage=(e)=>{
  if(e.source!==parent)return;
  onmessage=null;
  let over=false;
  const say=(m)=>{if(over)return;over=true;parent.postMessage(m,"*")};
  try{
    const w=new Worker(URL.createObjectURL(new Blob([e.data.program],{type:"text/javascript"})));
    const end=(m)=>{w.terminate();say(m)};
    w.onerror=(x)=>{x.preventDefault();end({why:"error"})};
    w.onmessageerror=()=>end({why:"bad"});
    w.onmessage=(x)=>end(typeof x.data!=="string"?{why:"bad"}:x.data.length>${PICTURE_MAX}?{why:"big"}:{picture:x.data});
    w.postMessage(e.data.facts);
  }catch(_){say({why:"error"})}
};
parent.postMessage({ready:true},"*");
</script></body></html>`;

const WHYS: readonly string[] = ["error", "slow", "big", "bad"] satisfies Why[];

/** Run it with these facts. `done` is told once: the picture's text, or why there is none. Returns stop: nothing is told after it. */
export function runProgram(host: HTMLElement, clock: Pick<Clock, "later">, program: string, facts: unknown, done: (r: { picture: string } | { why: Why }) => void): () => void {
  const doc = host.ownerDocument;
  const win = doc.defaultView;
  const frame = doc.createElement("iframe");
  let over = false;
  const stop = (): void => {
    over = true;
    cancel();
    win?.removeEventListener("message", heard);
    frame.remove();
  };
  const finish = (r: { picture: string } | { why: Why }): void => {
    if (over) return;
    stop();
    done(r);
  };
  const heard = (e: MessageEvent): void => {
    if (over || !e.source || e.source !== frame.contentWindow) return;
    const m = e.data as { ready?: unknown; picture?: unknown; why?: unknown } | null;
    // its origin is opaque, so no address can be named; the frame holds only our own page, which can not be taken elsewhere
    if (m?.ready === true) return frame.contentWindow?.postMessage({ program: wholeProgram(program), facts }, "*");
    if (typeof m?.picture === "string") return finish({ picture: m.picture });
    finish({ why: typeof m?.why === "string" && WHYS.includes(m.why) ? (m.why as Why) : "bad" });
  };
  const cancel = clock.later(RUN_WITHIN_MS, () => finish({ why: "slow" }));
  win?.addEventListener("message", heard);
  frame.className = "bd-run";
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.referrerPolicy = "no-referrer";
  frame.srcdoc = FRAME;
  host.append(frame);
  return stop;
}
