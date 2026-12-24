// The guest's page: join with a name, hear the others, be heard, leave. One module script, no framework, no storage, no cookie: the link is the whole credential and it is the page's own address.
import { createMesh } from "./mesh.js";
import { createVoicePlayer } from "./player.js";
import { realClock } from "./clock.js";

const base = location.pathname.replace(/\/+$/, "");
const $ = (id) => document.getElementById(id);
const say = (text, bad) => {
  $("status").textContent = text;
  $("status").className = bad ? "bad" : "";
};
const post = async (op, body) => {
  // never the Space's own session: the link is the only credential this page sends
  const r = await fetch(`${base}/${op}`, { method: "POST", credentials: "omit", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(b.error?.message ?? "That did not work."), { status: r.status, code: b.error?.code });
  return b.data;
};

let me = "";
let names = {};
let mesh = null;
let player = null;
let stream = null;
let events = null; // the AbortController of the stream
let muted = false;
let servers = [];

const nameOf = (p) => (p.who === me ? "You" : (names[p.who] ?? p.name ?? (p.kind === "agent" ? "An assistant" : p.kind === "outside" ? "A guest" : "Someone")));
function draw(huddle) {
  const ul = $("people");
  ul.textContent = "";
  for (const p of huddle.parties.filter((x) => x.state === "in")) {
    const li = document.createElement("li");
    li.textContent = nameOf(p) + (p.muted ? " (muted)" : "") + (p.speaking ? " is speaking" : "");
    ul.appendChild(li);
  }
}
function remote(who, s) {
  let a = document.getElementById(`a-${who}`);
  if (!a) {
    a = document.createElement("audio");
    a.id = `a-${who}`;
    a.autoplay = true;
    $("audio").appendChild(a);
  }
  a.srcObject = s;
  a.play().catch(() => say("Tap the page to hear the others.", true));
}
function frame(f) {
  if (f.t === "hsig") void mesh.signal(f.from, { kind: f.kind, data: f.data });
  else if (f.t === "hroster") draw(f.huddle);
  else if (f.t === "hstart" || f.t === "haudio" || f.t === "hend" || f.t === "hcut") player.frame(f);
}

// the room's frames for this guest: server-sent events read with fetch, so the request can omit credentials (the browser's own event stream object would carry the Space cookie)
async function follow(signal) {
  for (let tries = 0; tries < 5 && !signal.aborted; tries++) {
    try {
      const r = await fetch(`${base}/stream`, { credentials: "omit", signal });
      if (!r.ok) {
        say("This link no longer works. Ask the person who sent it for a new one.", true);
        return;
      }
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      tries = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let at;
        while ((at = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, at);
          buf = buf.slice(at + 2);
          const line = block.split("\n").find((l) => l.startsWith("data: "));
          if (line) frame(JSON.parse(line.slice(6)));
        }
      }
    } catch {
      if (signal.aborted) return;
    }
    await realClock.sleep(1000);
  }
  if (!signal.aborted) say("The connection was lost. Reload this page to join again.", true);
}

async function join() {
  $("join").disabled = true;
  try {
    // the click is the person's say-so: the audio output starts here, and the microphone is asked for
    const Ctx = window.AudioContext || window.webkitAudioContext;
    player = createVoicePlayer(new Ctx());
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      stream = null;
      say("The microphone is blocked, so you can listen but not speak. Allow it in the address bar and join again to speak.");
    }
    const out = await post("join", { name: $("name").value.trim() });
    me = out.me.who;
    servers = out.ice?.servers ?? [];
    names = out.names ?? {};
    mesh = createMesh({
      me,
      stream,
      send: (to, s) => post("signal", { to, kind: s.kind, data: s.data }),
      // the Space's own relay, when it has one: nobody else is asked, and the credentials are asked for again before they run out
      newPeer: () => new RTCPeerConnection({ iceServers: servers }),
      ...(out.ice ? { clock: realClock, iceTtl: out.ice.ttl, refreshIce: async () => { const r = await post("ice"); if (!r.ice) return null; servers = r.ice.servers; return { config: { iceServers: servers }, ttl: r.ice.ttl }; } } : {}),
      onRemote: remote,
    });
    events = new AbortController();
    void follow(events.signal);
    draw(out.huddle);
    mesh.join(out.huddle.parties);
    $("pre").hidden = true;
    $("in").hidden = false;
    if (stream) say("You are in. Everyone can hear you.");
  } catch (e) {
    $("join").disabled = false;
    say(e.message, true);
  }
}
async function leave() {
  events?.abort();
  mesh?.close();
  for (const t of stream?.getTracks() ?? []) t.stop();
  await post("leave").catch((e) => say(e.message, true));
  $("in").hidden = true;
  $("gone").hidden = false;
}

try {
  const view = await post("view");
  if (view.huddle.parties.filter((p) => p.state === "in").length > 0) $("who").textContent = "The huddle is going on.";
  $("pre").hidden = false;
  $("name").value = view.me.name ?? "";
} catch (e) {
  $("bad").hidden = false;
  $("bad").textContent = e.message;
}
$("join").onclick = join;
$("leave").onclick = leave;
$("mute").onclick = async () => {
  muted = !muted;
  for (const t of stream?.getAudioTracks() ?? []) t.enabled = !muted;
  $("mute").textContent = muted ? "Unmute" : "Mute";
  await post("mute", { on: muted }).catch((e) => say(e.message, true));
};
addEventListener("pagehide", () => {
  if (me) void fetch(`${base}/leave`, { method: "POST", credentials: "omit", keepalive: true, headers: { "content-type": "application/json" }, body: "{}" });
});
