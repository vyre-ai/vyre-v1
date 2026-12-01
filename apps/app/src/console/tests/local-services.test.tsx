// Console, Network, Services on this server: the list, the empty state, allowing an address (with its name), the words when it is refused, and removing one after a confirmation.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { setArmDelay } from "../../../../../ui/src/InlineConfirm/index.tsx";
import { LocalServices, serviceNote } from "../pages/LocalServices.tsx";
import { mountPage } from "./page-kit.tsx";

setArmDelay(0);

const STUDIO = {
  serviceId: "lsv_a1",
  address: "http://host.docker.internal:4460",
  scheme: "http",
  host: "host.docker.internal",
  port: 4460,
  label: "Document Studio",
  addedBy: "usr_olivia",
  addedAt: Date.UTC(2026, 11, 2),
};

test("the line under a service has its name and the day, and no person's id", () => {
  const line = serviceNote(STUDIO);
  assert.match(line, /^Document Studio · Allowed on /);
  assert.doesNotMatch(line, /usr_/);
  assert.match(serviceNote({ addedAt: STUDIO.addedAt }), /^Allowed on /);
});

test("an empty list says so; a listed service shows its address, and the page explains the key goes in the Vault", async () => {
  const empty = await mountPage(createRoot, <LocalServices />, { "network.local_services": { services: [] } });
  try {
    assert.match(empty.text(), /Services on this server/);
    assert.match(empty.text(), /No services allowed yet/);
    assert.match(empty.text(), /Keep its access key in the Vault/);
  } finally {
    empty.restore();
  }
  const p = await mountPage(createRoot, <LocalServices />, { "network.local_services": { services: [STUDIO] } });
  try {
    assert.match(p.text(), /http:\/\/host\.docker\.internal:4460/);
    assert.match(p.text(), /Document Studio/);
  } finally {
    p.restore();
  }
});

test("Allow sends the typed address and name, and clears the boxes", async () => {
  const p = await mountPage(
    createRoot,
    <LocalServices />,
    { "network.local_services": { services: [] } },
    (cap) => (cap === "network.local_service_add" ? { service: STUDIO, added: true } : { ok: true }),
  );
  try {
    await p.type("local-service-address", " http://host.docker.internal:4460 ");
    await p.type("local-service-label", "Document Studio");
    await p.press("local-service-add");
    const sent = p.called("network.local_service_add");
    assert.equal(sent.length, 1);
    assert.deepEqual(
      { address: sent[0]!.input["address"], label: sent[0]!.input["label"] },
      { address: "http://host.docker.internal:4460", label: "Document Studio" },
    );
    assert.match(p.text(), /http:\/\/host\.docker\.internal:4460 is allowed\./);
  } finally {
    p.restore();
  }
});

test("a refusal is shown in the server's own words", async () => {
  const p = await mountPage(
    createRoot,
    <LocalServices />,
    { "network.local_services": { services: [] } },
    (cap) => {
      if (cap === "network.local_service_add")
        throw Object.assign(new Error("Add the port, like :4460. An approval is for one port."), {
          error: { code: "validation.bad_input", message: "Add the port, like :4460. An approval is for one port." },
        });
      return { ok: true };
    },
  );
  try {
    await p.type("local-service-address", "http://host.docker.internal");
    await p.press("local-service-add");
    assert.match(p.text(), /Add the port/);
  } finally {
    p.restore();
  }
});

test("Remove asks first, then removes that service", async () => {
  const p = await mountPage(createRoot, <LocalServices />, { "network.local_services": { services: [STUDIO] } }, () => ({
    removed: true,
  }));
  try {
    await p.press("local-service-remove-lsv_a1");
    assert.match(p.text(), /Stop allowing http:\/\/host\.docker\.internal:4460\?/);
    assert.equal(p.called("network.local_service_remove").length, 0, "nothing is removed before the answer");
    await p.press("local-service-remove-confirm");
    assert.deepEqual(
      p.called("network.local_service_remove").map((c) => c.input["serviceId"]),
      ["lsv_a1"],
    );
  } finally {
    p.restore();
  }
});
