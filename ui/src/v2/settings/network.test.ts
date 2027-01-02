import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeEl, flush, press, type, words } from "./test-dom.ts";
import { makeNetwork, networkMaps } from "./network.ts";

type Press = { target: { closest(s: string): { dataset: { a: string; id?: string } } } };
type Typed = { target: { dataset: { in: string }; value: string } };
const STATUS = {
  address: "https://northwind.example.com", mode: "relay",
  certificate: { host: "northwind.example.com", expiresAt: Date.UTC(2027, 2, 1, 12), state: "healthy" },
  publicIngress: true,
  commands: [{ kind: "set_mode", target: "relay", state: "failed", at: Date.UTC(2026, 11, 1, 12), detail: "No answer" }],
};
const DOC = { serviceId: "s1", address: "http://host.docker.internal:4460", label: "Document Studio" };
const ALL = {
  "settings.whoami": { permissions: ["server.network"] },
  "settings.net-status": STATUS,
  "settings.net-endpoints": { endpoints: [{ kind: "direct", url: "https://direct.example.com", health: "down", rttMs: 41 }] },
  "settings.net-hosts": { hosts: [{ host: "forms.example.com", kind: "form", certificate: "degraded" }] },
  "settings.net-services": { services: [DOC] },
};

function mount(answers: Record<string, unknown> = ALL, onAct: (a: string, i: unknown) => unknown = () => ({})) {
  const el = fakeEl(), acts: { a: string; input: unknown }[] = [];
  const net = makeNetwork({
    ask: async (q: string) => structuredClone(answers[q] ?? null),
    act: async (a: string, input: unknown) => { acts.push({ a, input }); return onAct(a, input); },
    redraw: () => { el.innerHTML = net.html(); },
    L: (t: string, cls = "") => `<p class="vs-l ${cls}">${t}</p>`,
    pw: (t: string, a: string, attrs = "") => `<button data-a="${a}" ${attrs}>${t}</button>`,
    btn: (t: string, a: string, attrs = "") => `<button data-a="${a}" ${attrs}>${t}</button>`,
    inp: (k: string, ph: string, v: string) => `<input data-in="${k}" placeholder="${ph}" value="${v.replace(/"/g, "&quot;")}">`,
  });
  el.addEventListener("click", (e: Press) => { const d = e.target.closest("[data-a]").dataset; assert.ok(d.a.startsWith("nw-"), d.a); net.press(d.a.slice(3), d.id ?? ""); });
  el.addEventListener("input", (e: Typed) => { assert.ok(e.target.dataset.in.startsWith("nw")); net.input(e.target.dataset.in, e.target.value); });
  el.innerHTML = net.html();
  return { el, net, acts, say: () => words(el) };
}
async function open(answers?: Record<string, unknown>, onAct?: (a: string, i: unknown) => unknown) {
  const m = mount(answers, onAct);
  await m.net.load();
  return m;
}
const tick = async () => { for (let i = 0; i < 4; i++) await flush(); };

test("a change to the phone address is said in words, not as the data it was asked with", async () => {
  const commands = [
    { kind: "phone_claim", target: JSON.stringify({ name: "", nickname: "" }), state: "applied", at: 1 },
    { kind: "phone_release", target: "quiet-owl", state: "applied", at: 1 },
    { kind: "reconnect", target: "srv_1", state: "pending", at: 1 },
  ];
  const m = await open({ ...ALL, "settings.net-status": { ...STATUS, commands } });
  const t = m.say();
  for (const x of ["Make an address for your iPhone: done.", "Give up the iPhone address quiet-owl: done.", "Reconnect a server: waiting."]) assert.ok(t.includes(x), `${x} :: ${t}`);
  assert.ok(!/phone_claim|nickname|srv_1/.test(t), t);
});

test("says it is reading, then shows the address, the certificate, changes, ways to connect, public addresses and services", async () => {
  const m = mount();
  assert.match(m.say(), /Reading the network\./);
  await m.net.load();
  const s = m.say();
  for (const want of [/https:\/\/northwind\.example\.com/, /Through the relay/, /Outside access is on/, /Certificate for northwind\.example\.com: fine/, /2027/,
    /Change connection to the relay: failed\. No answer/, /Direct: https:\/\/direct\.example\.com, not working, 41 ms/, /Form: forms\.example\.com, certificate needs attention/,
    /Document Studio/, /http:\/\/host\.docker\.internal:4460/]) assert.match(s, want);
  assert.doesNotMatch(s, /\u2014/);
});

test("empty lists say so", async () => {
  const m = await open({ ...ALL, "settings.net-status": { ...STATUS, commands: [] }, "settings.net-endpoints": { endpoints: [] }, "settings.net-hosts": { hosts: [] }, "settings.net-services": { services: [] } });
  for (const want of [/No changes yet\./, /No ways to connect reported\./, /No public addresses reported\./, /No services allowed yet\./]) assert.match(m.say(), want);
});

test("what could not be loaded is said for each list, and can be tried again", async () => {
  const answers: Record<string, unknown> = { "settings.whoami": ALL["settings.whoami"] };
  const m = await open(answers);
  for (const want of [/The address could not be loaded\./, /Ways to connect could not be loaded\./, /Public addresses could not be loaded\./, /Services could not be loaded\./]) assert.match(m.say(), want);
  Object.assign(answers, ALL);
  press(m.el, "Try again");
  await tick();
  assert.match(m.say(), /Through the relay/);
});

test("someone who may not manage the network gets one plain line and no control", async () => {
  const m = await open({ "settings.whoami": { permissions: [] } });
  assert.equal(m.say(), "An owner or admin looks after the network.");
});

test("text from data is never markup", async () => {
  const bad = '<img src=x onerror="a()">';
  const m = await open({ ...ALL, "settings.net-services": { services: [{ serviceId: bad, address: bad, label: bad }] }, "settings.net-hosts": { hosts: [{ host: bad, kind: bad, certificate: "healthy" }] }, "settings.net-status": { ...STATUS, address: bad, commands: [{ kind: bad, target: bad, state: "failed", at: 1, detail: bad }] } });
  assert.doesNotMatch(m.el.innerHTML, /<img/);
});

test("renewing the certificate asks the server for that host", async () => {
  const m = await open();
  press(m.el, "Renew certificate");
  await tick();
  assert.deepEqual(m.acts, [{ a: "settings.net-renew", input: { host: "northwind.example.com" } }]);
  assert.match(m.say(), /Renewal asked for\./);
});

test("switching the way in is confirmed first, and a refusal says why", async () => {
  const m = await open(ALL, () => { throw Object.assign(new Error("x"), { sentence: "Set an own domain first.", code: "validation.precondition_failed" }); });
  press(m.el, "Use your own domain");
  assert.match(m.say(), /Active connections may reconnect\./);
  assert.equal(m.acts.length, 0);
  press(m.el, "Yes, switch");
  await tick();
  assert.deepEqual(m.acts, [{ a: "settings.net-mode", input: { mode: "own_domain" } }]);
  assert.match(m.say(), /Not switched\. Set an own domain first\./);
});

test("a space on its own domain is offered the relay", async () => {
  const m = await open({ ...ALL, "settings.net-status": { ...STATUS, mode: "own_domain" } });
  press(m.el, "Use the relay");
  press(m.el, "Yes, switch");
  await tick();
  assert.deepEqual(m.acts, [{ a: "settings.net-mode", input: { mode: "relay" } }]);
});

test("checking outside access says what was found", async () => {
  const answers: Record<string, unknown> = { ...ALL, "settings.net-reachable": { reachable: false, detail: "Port 443 is closed." } };
  const m = await open(answers);
  press(m.el, "Check outside access");
  await tick();
  assert.match(m.say(), /Forms and webhooks cannot reach this Space from outside\. Port 443 is closed\./);
  delete answers["settings.net-reachable"];
  press(m.el, "Check outside access");
  await tick();
  assert.match(m.say(), /Outside access could not be checked\./);
});

test("an own domain is confirmed, then the DNS records to set are listed", async () => {
  const m = await open(ALL, () => ({ dnsOk: false, records: [{ type: "CNAME", name: "space.example.com", value: "relay.example.com" }] }));
  press(m.el, "Set domain");
  assert.match(m.say(), /Type a domain name first\./);
  type(m.el, "nwdomain", " space.example.com ");
  press(m.el, "Set domain");
  assert.match(m.say(), /Change the address of this Space to space\.example\.com\?/);
  assert.equal(m.acts.length, 0);
  press(m.el, "Yes, change it");
  await tick();
  assert.deepEqual(m.acts, [{ a: "settings.net-domain", input: { domain: "space.example.com" } }]);
  assert.match(m.say(), /DNS is not right yet\./);
  assert.match(m.say(), /CNAME space\.example\.com relay\.example\.com/);
});

test("a domain whose DNS is right, one with no instructions, and one that waits for approval", async () => {
  for (const [out, want] of [
    [{ dnsOk: true, records: [] }, /DNS is right\. The change has been asked for\./],
    [{ dnsOk: false, records: [] }, /The server did not give DNS instructions\./],
    [{ status: "held" }, /Waiting for approval\./],
  ] as const) {
    const m = await open(ALL, () => out);
    type(m.el, "nwdomain", "space.example.com");
    press(m.el, "Set domain");
    press(m.el, "Yes, change it");
    await tick();
    assert.match(m.say(), want);
  }
});

test("allowing a service sends its address and name", async () => {
  const m = await open(ALL, () => ({ added: true, service: DOC }));
  press(m.el, "Allow");
  assert.match(m.say(), /Type an address first\./);
  type(m.el, "nwaddr", DOC.address);
  type(m.el, "nwlabel", "Document Studio");
  press(m.el, "Allow");
  await tick();
  assert.deepEqual(m.acts, [{ a: "settings.net-service-add", input: { address: DOC.address, label: "Document Studio" } }]);
  assert.match(m.say(), /Document Studio is allowed\./);
});

test("a service already allowed says so, a waiting one says it waits, and a refused one keeps what was typed", async () => {
  const already = await open(ALL, () => ({ added: false, service: DOC }));
  type(already.el, "nwaddr", DOC.address);
  press(already.el, "Allow");
  await tick();
  assert.match(already.say(), /was already allowed\./);
  const waits = await open(ALL, () => ({ status: "held" }));
  type(waits.el, "nwaddr", DOC.address);
  press(waits.el, "Allow");
  await tick();
  assert.match(waits.say(), /Waiting for approval\./);
  assert.doesNotMatch(waits.say(), /is allowed/);
  const no = await open(ALL, () => { throw Object.assign(new Error("x"), { code: "permission.role_lacks_permission" }); });
  type(no.el, "nwaddr", "http://a:1");
  press(no.el, "Allow");
  await tick();
  assert.match(no.say(), /Not added\. Your role does not allow that\./);
  assert.match(no.el.innerHTML, /value="http:\/\/a:1"/);
});

test("removing a service is confirmed first", async () => {
  const m = await open();
  press(m.el, "Remove");
  assert.match(m.say(), /Stop allowing Document Studio\? Anything that uses it stops working\./);
  assert.equal(m.acts.length, 0);
  press(m.el, "Yes, remove it");
  await tick();
  assert.deepEqual(m.acts, [{ a: "settings.net-service-remove", input: { serviceId: "s1" } }]);
});

test("the names it reads and does go to the server's network capabilities", () => {
  assert.deepEqual(Object.fromEntries(Object.entries(networkMaps.get!).map(([k, v]) => [k, v.cap])), {
    "settings.net-status": "network.status", "settings.net-endpoints": "network.endpoints", "settings.net-hosts": "network.public_hostnames",
    "settings.net-services": "network.local_services", "settings.net-reachable": "network.ingress_check",
  });
  assert.deepEqual(Object.fromEntries(Object.entries(networkMaps.act!).map(([k, v]) => [k, v.cap])), {
    "settings.net-domain": "network.domain_set", "settings.net-mode": "network.relay_set", "settings.net-renew": "network.certificate_renew",
    "settings.net-service-add": "network.local_service_add", "settings.net-service-remove": "network.local_service_remove",
  });
});

test("a server reached without a domain is not said to have one, nor a certificate", async () => {
  const address = "http://127.0.0.1:8787";
  const m = await open({ ...ALL, "settings.net-status": { ...STATUS, mode: "own_domain", address, certificate: { host: address, state: "healthy" } } });
  assert.match(m.say(), /Address: http:\/\/127\.0\.0\.1:8787\. Reached directly\./);
  assert.doesNotMatch(m.say(), /Certificate for|Renew certificate|Your own domain\./);
});
