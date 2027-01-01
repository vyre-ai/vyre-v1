// One handler per forum capability.
import { post, react, reply } from "./posts.ts";
import { feed, get } from "./read.ts";
import { did } from "./did.ts";
import { choose } from "./choices.ts";
import { file } from "./files.ts";
import { show } from "./show.ts";
import { fromChat, takeBack } from "./taken.ts";
import { makeJob } from "./job.ts";
import { takeSkill } from "./teach.ts";
import { follow, topics } from "./topics.ts";

export const handlers = {
  "forum.post": post,
  "forum.reply": reply,
  "forum.react": react,
  "forum.choose": choose,
  "forum.feed": feed,
  "forum.get": get,
  "forum.did": did,
  "forum.file": file,
  "forum.take_skill": takeSkill,
  "forum.topics": topics,
  "forum.follow": follow,
  "forum.show": show,
  "forum.take_back": takeBack,
  "forum.from_chat": fromChat,
  "forum.make_job": makeJob,
};
