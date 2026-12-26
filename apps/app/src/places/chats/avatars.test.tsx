// The faces on every Chats surface come from one rule: the assistant is the Vyre mark, an agent its face from its id, a person their own.
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { resetAssistant, setAssistantId } from "../../../../../ui/src/Avatar/index.tsx";
import { Face as NeedsFace } from "./needsyou/parts.tsx";
import { Face as SideFace } from "./sidebar/parts.tsx";

const mark = /data-avatar="assistant"/;
const setup = (): void => {
  resetAssistant();
  setAssistantId("agt_me");
};

test("message rows and Needs you rows show the assistant as the Vyre mark, whatever it is called", () => {
  setup();
  assert.match(
    renderToStaticMarkup(<NeedsFace name="Ilian’s Assistant" seedId="agt_me" kind="agent" size={20} />),
    mark,
  );
  assert.match(renderToStaticMarkup(<NeedsFace name="Ilian Assistant" seedId="agt_me" size={26} />), mark);
});

test("an agent shows its face tile and a person their avatar", () => {
  setup();
  const agent = renderToStaticMarkup(<SideFace name="Scout" seedId="agt_scout" kind="agent" size={18} />);
  assert.match(agent, /data-avatar="agent"/);
  assert.doesNotMatch(agent, mark);
  assert.match(
    renderToStaticMarkup(<SideFace name="Maya Chen" seedId="usr_maya" kind="person" size={18} />),
    /data-avatar="person"/,
  );
});
