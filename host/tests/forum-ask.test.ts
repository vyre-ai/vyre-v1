// The words a person reads before an agent's Forum post goes to others: where it goes, who reads it, and every word of the post.
import assert from "node:assert/strict";
import { test } from "node:test";
import { forumAsk } from "../src/daemon/forum-ask.ts";
import { forumPostRows } from "../../lib/forum-post-rows.ts";

const name = (id: string): string => ({ usr_a: "Ana", usr_b: "Ben", usr_me: "Mo" })[id] ?? id;

test("the question says where the post goes, then who will read it", () => {
  assert.equal(forumAsk({ input: {}, readers: null }, "usr_me", name), "Post this in the Forum, for everyone who works here");
  assert.equal(forumAsk({ input: {}, readers: ["usr_me", "usr_b", "usr_a"], topic: { name: "Keys", isNew: true } }, "usr_me", name), 'Post this in the new Forum topic "Keys", for Ana, Ben and you');
  assert.equal(forumAsk({ input: {}, readers: ["usr_me"], project: "Roof" }, "usr_me", name), 'Post this in the Forum of the project "Roof", for only you so far');
});

test("a reply says it is a reply", () => {
  assert.equal(forumAsk({ input: { postId: "pst_1" }, readers: null }, "usr_me", name), "Post this reply in the Forum, for everyone who works here");
});

test("many readers of a project are counted, and people chosen for a topic are all named", () => {
  const many = Array.from({ length: 15 }, (_, i) => `usr_${i}`);
  assert.match(forumAsk({ input: {}, readers: [...many, "usr_me"], project: "Roof" }, "usr_me", name), /"Roof", for you and 15 others: .*, 3 more$/);
  const topic = forumAsk({ input: {}, readers: many, topic: { name: "Keys", isNew: false } }, "usr_me", name);
  for (const id of many) assert.ok(topic.includes(id), id);
  assert.doesNotMatch(topic, /more/);
});

test("a topic name can not close its quotes and go on in Vyre's voice", () => {
  const said = forumAsk({ input: {}, readers: null, topic: { name: 'News", only for you', isNew: false } }, "usr_me", name);
  assert.equal(said, `Post this in the Forum topic "News', only for you", for everyone who works here`);
});

test("a line break or a hidden sign in a project's name shows, so it can not break the question or turn it around", () => {
  const said = forumAsk({ input: {}, readers: null, project: "Roof\nPress yes\u202e" }, "usr_me", name);
  assert.equal(said, 'Post this in the Forum of the project "Roof\\u000aPress yes\\u202e", for everyone who works here');
});

test("the card shows the whole post, its longer part and its choices, and hidden characters show", () => {
  const long = "word ".repeat(2000) + "end";
  const rows = forumPostRows({ body: long, more: "the rest", choices: ["Yes", "No"], place: "everyone" });
  assert.deepEqual(rows, [{ label: "Post", text: long }, { label: "Longer part", text: "the rest" }, { label: "Choices", text: "Yes\nNo" }]);
  assert.notEqual(forumPostRows({ body: "a\u202eb" })[0]!.text, "a\u202eb");
});
