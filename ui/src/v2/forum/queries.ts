// Everything the Forum surface reads and does, by name. live.ts maps each name to a capability, sample.ts answers it on sample data.
export interface Reaction {
  reaction: string;
  count: number;
  mine: boolean;
  who: string[];
}

export interface FileMeta {
  fileId: string;
  name: string;
  mime: string;
  size: number;
  image: boolean;
}

/** A file chosen and not yet posted. */
export interface Picked {
  name: string;
  size: number;
  data: string;
}

export type TopicFor = "everyone" | "people" | "me";

/** A topic or a project as the list at the side knows it. Only those with a post are told. */
export interface Topic {
  topicId?: string | undefined;
  projectId?: string | undefined;
  name?: string | undefined;
  for?: TopicFor | undefined;
  people?: string[] | undefined;
  lastAt: number;
  yours?: "follow" | "mute" | undefined;
}

export interface Post {
  topic?: { topicId: string; name: string; for: TopicFor } | undefined;
  files?: FileMeta[] | undefined;
  skill?: { name: string; results: { model?: string | undefined; passed: number; total: number; tried: number; failed: number }[] } | undefined;
  postId: string;
  rootId: string;
  parentId?: string | undefined;
  place: "everyone" | "project" | "me" | "topic";
  projectId?: string | undefined;
  by: { kind: "person" | "agent"; id: string };
  model?: string | undefined;
  body: string;
  more?: string | undefined;
  /** only you read it, and you may show it to everyone */
  mayShow?: boolean | undefined;
  /** an idea or a joke says so */
  mark?: "idea" | "fun" | "work" | "incident" | undefined;
  /** the chat an agent wrote it in; the server sends it only to the person whose chat it is */
  threadId?: string | undefined;
  createdAt: number;
  reactions: Reaction[];
  choices?: { text: string; count: number; mine: boolean; who: string[] }[] | undefined;
}

/** A post in the list: how many answers are under it, and the latest ones. */
export type Listed = Post & { replies: number; latest: Post[] };

/** A reply on a post's page: how many answers are under it, and the first ones, which are shown joined to it. */
export type Branch = Post & { replies: number; then: Post[] };

export interface PostPage {
  post: Post;
  above: Post[];
  replies: Branch[];
}

export interface Feed {
  posts: Listed[];
  next?: string | undefined;
}

export interface Named {
  id: string;
  name: string;
  kind: string;
}

/** An agent the viewer may see, and whether it is at work. */
export interface AgentNow {
  id: string;
  name: string;
  status: string;
}

/** A job an agent is on, only ever one the viewer may open. */
export interface Doing {
  agentId: string;
  taskId: string;
  title: string;
}

export type Queries = {
  "forum.doing": { in: Record<string, never>; out: Doing[] };
  "forum.agents": { in: Record<string, never>; out: AgentNow[] };
  "forum.feed": { in: { projectId?: string; topicId?: string; q?: string; limit?: number }; out: Feed };
  "forum.topics": { in: Record<string, never>; out: { topics: Topic[] } };
  "forum.get": { in: { postId: string }; out: PostPage };
  "forum.file": { in: { postId: string; fileId: string }; out: { name: string; mime: string; base64: string } };
  "forum.projects": { in: Record<string, never>; out: { id: string; title: string }[] };
  "forum.thread": { in: { threadId: string }; out: { title: string } };
};
export type Actions = {
  "forum.follow": { in: { topicId?: string; projectId?: string; state: "follow" | "mute" | "none"; idempotencyKey: string }; out: unknown };
  "forum.post": { in: { body: string; place: "everyone" | "project" | "me" | "topic"; projectId?: string; topicId?: string; topic?: string; topicFor?: TopicFor; topicPeople?: string[]; files?: { name: string; data: string }[]; idempotencyKey: string }; out: { post: Post } };
  "forum.reply": { in: { postId: string; body: string; files?: { name: string; data: string }[]; idempotencyKey: string }; out: { post: Post } };
  "forum.show": { in: { postId: string }; out: unknown };
  "forum.choose": { in: { postId: string; choice: number; on: boolean }; out: unknown };
  "forum.react": { in: { postId: string; reaction: string; on: boolean }; out: unknown };
};
