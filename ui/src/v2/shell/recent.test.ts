// The last talks on Home say a name once.
import assert from "node:assert/strict";
import test from "node:test";
import { knowFaces } from "../faces/shapes.ts";
import { recentHtml } from "./recent.ts";

knowFaces([{ agentId: "agt_mira", name: "Mira" }]);

const words = (html: string): string => html.replace(/<[^>]+>/g, "|").split("|").filter((w) => w.trim()).join("|");
const chat = (title: string) => ({ id: "cht_1", title, at: 0, agents: ["agt_mira"], people: [] });

test("a chat nobody named shows who is in it once", () => {
  const html = recentHtml({ chats: [{ ...chat("New chat") }], people: {} }, "", 0);
  assert.equal(words(html).split("|").filter((w) => w === "Mira").length, 1);
});

test("a chat with a name keeps the agent beside it", () => {
  const html = recentHtml({ chats: [{ ...chat("Launch plan") }], people: {} }, "", 0);
  assert.match(words(html), /Launch plan\|Mira/);
});

test("an agent whose name has a comma is still said once", () => {
  knowFaces([{ agentId: "agt_long", name: "Records money, checks accounts and keeps the books" }]);
  const title = "Records money, checks accounts and keeps the books";
  const html = recentHtml({ chats: [{ id: "cht_2", title, at: 0, agents: ["agt_long"], people: [] }], people: {} }, "", 0);
  assert.equal(words(html).split("|").filter((w) => w === title).length, 1);
});
