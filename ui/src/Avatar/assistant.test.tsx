// The assistant is the Vyre mark unless a look is set; every other agent's face comes from its id; a person keeps their own.
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import {
  pickedFace,
  setAgentFaces,
  Avatar,
  avatarOf,
  resetAssistant,
  setAssistantId,
  setAssistantLook,
} from "./index.tsx";
import { agentName, assistantName } from "./assistant.ts";

const html = (p: Parameters<typeof Avatar>[0]): string => renderToStaticMarkup(<Avatar {...p} />);

test("the assistant is the Vyre mark by id, even after a rename", () => {
  resetAssistant();
  setAssistantId("agt_a");
  for (const name of ["Assistant", "Ilian Assistant", "Ilian’s Assistant"]) {
    const h = html({ ...avatarOf({ id: "agt_a", name, kind: "agent" }), size: 20 });
    assert.match(h, /data-avatar="assistant"/, name);
    assert.match(h, /class="vmark"/, name);
  }
});

test("an agent keeps one face by id across renames; another id draws another face", () => {
  resetAssistant();
  setAssistantId("agt_a");
  const a = avatarOf({ id: "agt_scout", name: "Scout", kind: "agent" });
  const b = avatarOf({ id: "agt_scout", name: "Scout Prime", kind: "agent" });
  assert.equal(a.kind, "agent");
  assert.equal(a.seedId, b.seedId);
  assert.match(html({ ...a, size: 20 }), /data-avatar="agent"/);
  assert.notEqual(avatarOf({ id: "agt_other", name: "Scout", kind: "agent" }).seedId, a.seedId);
});

test("a person keeps their own avatar and photo", () => {
  resetAssistant();
  setAssistantId("agt_a");
  const p = avatarOf({ id: "usr_1", name: "Maya Chen", kind: "person", photo: "https://x.test/m.png" });
  assert.equal(p.kind, "person");
  assert.match(html({ ...p, size: 20 }), /m\.png/);
  assert.match(html({ ...avatarOf({ id: "usr_2", name: "Omar" }), size: 20 }), /data-avatar="person"/);
});

test("a face picked on an agent's page wins over its id everywhere; a stored slug does not", () => {
  setAgentFaces([
    { id: "agt_a", face: "pick-abc" },
    { id: "agt_b", face: "intake" },
  ]);
  assert.equal(pickedFace("agt_a"), "pick-abc");
  assert.equal(pickedFace("agt_b"), "");
  assert.equal(pickedFace(undefined), "");
  resetAssistant();
  assert.equal(pickedFace("agt_a"), "");
});

test("a face picked on an agent's page wins over its id everywhere; a stored slug does not", () => {
  setAgentFaces([
    { id: "agt_a", face: "pick-abc" },
    { id: "agt_b", face: "intake" },
  ]);
  assert.equal(pickedFace("agt_a"), "pick-abc");
  assert.equal(pickedFace("agt_b"), "");
  assert.equal(pickedFace(undefined), "");
  resetAssistant();
  assert.equal(pickedFace("agt_a"), "");
});

test("a look set in Settings replaces the mark, and clearing it brings the mark back", () => {
  resetAssistant();
  setAssistantId("agt_a");
  setAssistantLook("look-tide");
  const looked = html({ ...avatarOf({ id: "agt_a", name: "Ilian’s Assistant", kind: "agent" }), size: 20 });
  assert.doesNotMatch(looked, /class="vmark"/);
  setAssistantLook(null);
  assert.match(
    html({ ...avatarOf({ id: "agt_a", name: "Ilian’s Assistant", kind: "agent" }), size: 20 }),
    /class="vmark"/,
  );
});

test("the assistant has one name: Assistant until its person renames it, whatever the server filed it under", () => {
  for (const filed of [
    "Assistant",
    "Assistant 3f9a2b",
    "My Assistant",
    "Nadia\u2019s Assistant",
    "Nadia's Assistant",
    "nadia\u2019s assistant",
    "Nadia\u2019s Assistant 3f9a",
    "Nadia Assistant",
  ])
    assert.equal(assistantName(filed, "Nadia Noor"), "Assistant", filed);
  assert.equal(assistantName("James\u2019 Assistant", "James Cross"), "Assistant");
  for (const chosen of ["Jarvis", "Billing Assistant", "Sam\u2019s Assistant", "Assistant to the regional manager"])
    assert.equal(assistantName(chosen, "Nadia Noor"), chosen, chosen);
  assert.equal(assistantName("Assistant", ""), "Assistant", "a person with no name yet");
});

test("a list read straight from the server shows that one name for the assistant and nobody else's changes", () => {
  resetAssistant();
  setAssistantId("agt_me", "Assistant");
  assert.equal(agentName("agt_me", "Nadia\u2019s Assistant"), "Assistant");
  assert.equal(agentName("agt_other", "Scout"), "Scout");
  resetAssistant();
});

test("an assistant or a person with no name does not break the app: it reads Assistant", () => {
  const none = undefined as unknown as string;
  assert.equal(assistantName(none, "Nadia Noor"), "Assistant");
  assert.equal(assistantName("", "Nadia Noor"), "Assistant");
  assert.equal(assistantName("Jarvis", none), "Jarvis");
});
