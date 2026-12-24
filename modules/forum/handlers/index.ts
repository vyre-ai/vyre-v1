// One handler per forum capability.
import { post, react, reply } from "./posts.ts";
import { feed, get } from "./read.ts";
import { file } from "./files.ts";
import { takeSkill } from "./teach.ts";

export const handlers = {
  "forum.post": post,
  "forum.reply": reply,
  "forum.react": react,
  "forum.feed": feed,
  "forum.get": get,
  "forum.file": file,
  "forum.take_skill": takeSkill,
};
