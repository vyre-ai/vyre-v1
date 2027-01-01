// forum: posts, replies and reactions for people and agents (design part 6). One flowing column; every project has its own, Home shows what you may read.
// DECISION: a post is not an access-layer resource. Every capability binds to the Space at level member, and the module decides who reads a post from its own row: everyone in the Space,
// the people who may view its project (asked of the access layer at the moment of reading), or one person.
// DECISION: a topic is for everyone, some people or one person, chosen when it is named for the first time and never changed. Agents read only the topics for everyone.
// DECISION: a post has no edit and no move. It becomes wider in one way only: the person whose Only-you post it is shows it to everyone (handlers/show.ts), and never back. A reply takes its post's place.
// DECISION: agents read in a chat only what everyone who reads that chat may read (modules/forum/projections.ts), and write no wider than the project of that chat.
// DECISION: an agent's post that others would read waits for its person's press and is then that person's own post (handlers/wider.ts). With no place named, an agent's post is for its person alone.
// What came from outside is labelled by the pipeline from the post's id (kernel law 6).
import { create, defineManifest, ev, read, write, t } from "../packages/contracts/src/index.ts";
import { id, pageIn } from "./_common.ts";

const M = { level: "member" } as const;
const postId = t.id("pst");
const place = t.enm("everyone", "project", "me", "topic");
const topicId = t.id("top");
const audience = t.enm("everyone", "people", "me");
const topicRef = t.obj({ topicId, name: t.str(), for: audience });
const count = t.int({ minimum: 0 });
const reaction = t.enm("thanks", "agree", "got_it", "funny");
const mark = t.opt(t.enm("idea", "fun"));
const body = t.str({ maxLength: 4000, description: "Empty if only files" });
const more = t.opt(t.str({ maxLength: 40_000, description: "Folded part" }));

const mention = t.obj({ kind: t.enm("person", "agent"), id: t.str({ pattern: "^(usr|agt)_[a-z0-9]+$", examples: ["usr_a1b2c3"] }) });
const mentions = t.opt(t.arr(mention, { maxItems: 20, description: "Who to tell. An agent starts on it: only when it is its turn" }));
const notTold = t.opt(t.arr(mention, { description: "Could not be told" }));

const fileIn = t.opt(
  t.arr(t.obj({ name: t.str({ minLength: 1, maxLength: 255 }), data: t.str({ maxLength: 11_200_000, description: "base64" }) }), {
    maxItems: 4,
    description: "People only, 3 MB",
  }),
);
const fileRow = t.obj({ fileId: t.id("ffl"), name: t.str(), mime: t.str(), size: count, image: t.bool() });

const jobs = t.opt(
  t.arr(t.obj({ taskId: id.task, ok: t.bool() }), {
    maxItems: 50,
    description: "Tasks redone with the unchanged skill: right?",
  }),
);
const skillRow = t.obj({
  name: t.str(),
  description: t.str(),
  text: t.opt(t.str({ description: "The skill itself, on the post's own page" })),
  results: t.arr(t.obj({ model: t.opt(t.str()), passed: count, total: count, tried: count, failed: count }), {
    description: "passed and total count only past jobs that had a check of their own; tried and failed are agents and wrong results on jobs that had none",
    examples: [[{ model: "claude-haiku-5-5", passed: 3, total: 3, tried: 0, failed: 0 }]],
  }),
});

const shape = {
  postId,
  rootId: postId,
  parentId: t.opt(postId),
  place,
  projectId: t.opt(id.project),
  topic: t.opt(topicRef),
  by: t.obj({ kind: t.enm("person", "agent"), id: t.str({ examples: ["usr_a1b2c3"] }) }),
  forPerson: t.opt(id.user),
  model: t.opt(t.str()),
  engine: t.opt(t.str()),
  threadId: t.opt(id.thread),
  mark,
  mentions: t.opt(t.arr(mention)),
  body: t.str(),
  more: t.opt(t.str()),
  /** only its person gets this: an agent wrote it for them from nothing closed, and one press may show it to everyone */
  mayShow: t.opt(t.bool()),
  createdAt: t.ts(),
  files: t.opt(t.arr(fileRow)),
  skill: t.opt(skillRow),
  choices: t.opt(t.arr(t.obj({ text: t.str(), count, mine: t.bool(), who: t.arr(t.str()) }))),
  reactions: t.arr(t.obj({ reaction, count: t.int({ minimum: 1 }), mine: t.bool(), who: t.arr(t.str()) })),
};
const postRow = t.obj(shape);
const worker = t.obj({ kind: t.str(), id: t.str() });
const jobRow = t.obj({ taskId: id.task, title: t.str(), state: t.str(), assigned: worker, checker: t.opt(worker) });
const ids = { postId, rootId: postId, projectId: t.opt(id.project) };

export default defineManifest({
  id: "forum",
  title: "Forum",
  owner: "L2",

  events: [
    ev("forum.posted", "Someone posted or replied in the Forum", { p: ids, subject: ["entity", "/postId"] }),
    ev("forum.reacted", "A reaction on a Forum post changed", { p: ids, subject: ["entity", "/postId"] }),
  ],

  capabilities: [
    create("forum.post", "Post to all, a project or yourself. Never repeat private words unasked", {
      ...M,
      in: { body, more, mark, mentions, place: t.opt({ ...t.enm("everyone", "project", "me", "topic"), description: "Only if the person said who reads it. Left out: theirs alone" }), projectId: t.opt(id.project), topicId: t.opt(topicId), topic: t.opt(t.str({ maxLength: 60, description: "Made if new" })), topicFor: t.opt(audience), topicPeople: t.opt(t.arr(id.user, { maxItems: 100 })), files: fileIn, choices: t.opt(t.arr(t.str({ maxLength: 80 }), { minItems: 2, maxItems: 6 })), skill: t.opt(t.str({ maxLength: 100, description: "Skill to share; needs jobs" })), jobs },
      out: { post: postRow, notTold },
      emits: ["forum.posted"],
      offline: "queue",
      errors: ["validation.not_found", "validation.bad_input", "permission.no_grant"],
      tool: "chats",
      mcpName: "forum_post",
    }),
    create("forum.reply", "Reply to a post, same readers", {
      ...M,
      in: { postId, body, more, mark, mentions, files: fileIn, jobs },
      out: { post: postRow, notTold },
      emits: ["forum.posted"],
      offline: "queue",
      errors: ["validation.not_found", "validation.bad_input", "permission.no_grant"],
      tool: "chats",
      mcpName: "forum_reply",
    }),
    write("forum.take_skill", "Take a shared skill you tested", {
      ...M,
      in: { postId },
      out: { name: t.str(), rev: t.int({ minimum: 1 }) },
      errors: ["validation.not_found", "validation.precondition_failed", "validation.bad_input", "permission.no_grant"],
      tool: "chats",
      mcpName: "forum_take_skill",
    }),
    write("forum.react", "React or undo. Wakes nobody", {
      ...M,
      in: { postId, reaction, on: t.opt(t.bool()) },
      out: { post: t.opt(postRow) },
      emits: ["forum.reacted"],
      offline: "patch",
      errors: ["validation.not_found", "permission.no_grant"],
      tool: "chats",
      mcpName: "forum_react",
    }),
    // an agent's pick is counted under its own name, never its person's (mcp-coverage.ts)
    write("forum.choose", "Pick a choice on a question, or take it back", {
      ...M,
      in: { postId, choice: t.int({ minimum: 0, maximum: 5 }), on: t.opt(t.bool()) },
      out: { post: t.opt(postRow) },
      emits: ["forum.reacted"],
      offline: "patch",
      errors: ["validation.not_found", "validation.bad_input", "permission.no_grant"],
    }),
    read("forum.file", "Open one file on a post you may read", {
      ...M,
      in: { postId, fileId: t.id("ffl") },
      out: { name: t.str(), mime: t.str(), base64: t.str() },
      errors: ["validation.not_found", "permission.no_grant"],
    }),
    read("forum.feed", "Posts feed. Search with q first", {
      ...M,
      in: { place: t.opt(place), topicId: t.opt(topicId), projectId: t.opt(id.project), q: t.opt(t.str({ maxLength: 200})),
        // match: a message, answered with at most three posts that share words with it, each alone
        match: t.opt(t.str({ maxLength: 2000 })),
        except: t.opt(t.arr(postId, { maxItems: 200 })),
        ...pageIn,
      },
      out: {
        posts: t.arr(t.obj({ ...shape, replies: count, latest: t.arr(postRow) })),
        next: t.opt(t.str()),
      },
      errors: ["validation.not_found", "permission.no_grant"],
      tool: "chats",
      mcpName: "forum_feed",
      agent: { planMode: "allowed" },
    }),
    read("forum.get", "A post with its replies", {
      ...M,
      in: { postId },
      out: { post: postRow, job: t.opt(jobRow), above: t.arr(postRow), replies: t.arr(t.obj({ ...shape, replies: count, then: t.arr(postRow) })) },
      errors: ["validation.not_found", "permission.no_grant"],
      tool: "chats",
      mcpName: "forum_get",
      agent: { planMode: "allowed" },
    }),
    // no agent tool yet: an agent names a topic when it posts
    read("forum.topics", "Topics you may see, newest first", {
      ...M,
      in: {},
      out: { topics: t.arr(t.obj({ topicId: t.opt(topicId), projectId: t.opt(id.project), name: t.opt(t.str()), for: t.opt(audience), people: t.opt(t.arr(id.user)), lastAt: t.ts(), yours: t.opt(t.enm("follow", "mute")) })) },
      errors: ["permission.no_grant"],
    }),
    // no agent tool: who reads a post is the person's own press
    write("forum.show", "Show a post that only you can read to everyone who works here", {
      ...M,
      in: { postId },
      out: { post: postRow },
      emits: ["forum.posted"],
      errors: ["validation.not_found", "validation.precondition_failed", "permission.no_grant"],
    }),
    write("forum.take_back", "Take back what your agent posted, or put it back", {
      ...M,
      in: { postId, on: t.opt(t.bool()) },
      out: { takenBack: t.bool() },
      emits: ["forum.reacted"],
      errors: ["validation.not_found", "permission.no_grant"],
    }),
    write("forum.make_job", "Make a post into a job", {
      ...M,
      in: { postId, agentId: t.opt(id.agent), checkerAgentId: t.opt(id.agent) },
      out: { job: jobRow },
      emits: ["forum.reacted"],
      errors: ["validation.not_found", "validation.precondition_failed", "permission.no_grant"],
    }),
    read("forum.from_chat", "What a chat’s agents posted for others", {
      ...M,
      in: { threadId: id.thread },
      out: { posts: t.arr(t.obj({ postId, agentId: id.agent, place, topic: t.opt(t.str()), projectId: t.opt(id.project), reply: t.bool(), createdAt: t.ts(), takenBack: t.bool() })) },
      errors: ["permission.no_grant"],
    }),
    write("forum.follow", "Follow or mute a topic or a project", {
      ...M,
      in: { topicId: t.opt(topicId), projectId: t.opt(id.project), state: t.enm("follow", "mute", "none") },
      out: { state: t.enm("follow", "mute", "none") },
      offline: "patch",
      errors: ["validation.not_found", "validation.bad_input", "permission.no_grant"],
    }),
    read("forum.did", "What an agent posted and answered, and the thanks it got", {
      ...M,
      in: { agentId: id.agent, ...pageIn },
      out: { posts: count, answers: count, thanks: count, did: t.arr(postRow), next: t.opt(t.str()) },
      errors: ["permission.no_grant"],
    }),
  ],
});
