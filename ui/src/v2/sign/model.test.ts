import assert from "node:assert/strict";
import test from "node:test";
import { setCurrentZones } from "../../../../lib/zones.ts";
import { envelopeOf, sentOf, statusLine } from "./model.ts";

test("a signer keeps the number a reminder goes by, whatever their place in the list", () => {
  const e = envelopeOf({ envelopeId: "env_1", status: "sent", signers: [{ index: 1, name: "Andrea", status: "sent", order: 1 }, { index: 0, name: "Ilian", status: "sent", order: 2 }] });
  assert.deepEqual(e?.signers.map((s) => [s.name, s.index]), [["Andrea", 1], ["Ilian", 0]]);
});

test("a provider that sends no number falls back to the place in the list", () => {
  const e = envelopeOf({ envelopeId: "env_1", status: "sent", signers: [{ name: "Andrea", status: "sent" }, { name: "Ilian", status: "sent" }] });
  assert.deepEqual(e?.signers.map((s) => s.index), [0, 1]);
});

test("a reminder that was emailed says who got it; one that was not says why", () => {
  const link = { index: 1, name: "Andrea", email: "andrea@example.com", path: "/s/abc" };
  assert.deepEqual(sentOf({ link, emailed: true }, "https://space.example")?.emailed, ["andrea@example.com"]);
  const not = sentOf({ link, emailed: false, notice: "The email could not be sent." }, "https://space.example");
  assert.deepEqual([not?.emailed, not?.notice, not?.links[0]?.url], [[], "The email could not be sent.", "https://space.example/s/abc"]);
});

test("a mail that waits for the morning: the line says when the person gets it, and nothing once it has left", () => {
  setCurrentZones({ space: "UTC", viewer: "UTC" });
  try {
    const night = Date.UTC(2026, 11, 25, 22);
    const line = (mailAt: number, now = night, more: object[] = []): string | undefined => {
      const e = envelopeOf({ envelopeId: "env_1", status: "viewed", signers: [...more, { name: "Sam Reed", status: "sent", mailAt }] });
      assert.ok(e);
      const l = statusLine(e, now);
      assert.match(l.label, /^Waiting for /);
      return l.note;
    };
    const morning = Date.UTC(2026, 11, 26, 8);
    assert.equal(line(morning), "Sam gets it tomorrow at 8:00 AM");
    assert.equal(line(morning, Date.UTC(2026, 11, 26, 1)), "Sam gets it at 8:00 AM");
    assert.equal(line(Date.UTC(2026, 11, 28, 8)), "Sam gets it Mon at 8:00 AM");
    assert.equal(line(morning, night, [{ name: "Mia Tan", status: "viewed" }]), "Mia opened it \u00b7 Sam gets it tomorrow at 8:00 AM");
    assert.equal(line(morning, night, [{ name: "Mia Tan", status: "sent", mailAt: morning }]), "Mia and Sam get it tomorrow at 8:00 AM");
    assert.equal(line(morning, morning), undefined);
    // the few seconds to undo a send are no news
    assert.equal(line(night + 10_000), undefined);
  } finally {
    setCurrentZones(null);
  }
});
