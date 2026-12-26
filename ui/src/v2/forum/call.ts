// The @ list of the Forum box. An agent can only be called on a post in a project, so everywhere else it offers people only.
import { atList, atNames } from "../at-list.ts";

/** Set it up before the box listens for keys, so Enter picks a name and does not post. Returns the way to stop. */
export function callList(root: HTMLElement, field: HTMLTextAreaElement, data: { get(q: string): Promise<unknown> }, inProject: () => boolean): () => void {
  const all = atNames(data);
  return atList(root, (el) => el === field, (changed) => all(changed).filter((n) => n.kind === "person" || inProject()));
}
