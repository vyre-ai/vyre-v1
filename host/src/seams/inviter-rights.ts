// May this person give roles and groups by hand now? Asked by the invitations (modules/members/handlers/inviter-rights.ts). The answer is the door's own: a read that needs the same permission as
// access.roles.assign and access.groups.add_member, made as that person, so a lost role, an exception, a suspension or a removal counts at once.
import { authorize } from "../../../kernel/src/authorize/index.ts";
import { HostError } from "../routes/errors.ts";
import type { PeopleDeps } from "./people.ts";

/** What the door is asked. inviter-rights.test.ts holds it to the permission of giving a role and adding to a group. */
export const ASKED = "access.check";

export function mayGiveRolesFor(d: PeopleDeps): (space: string, person: string) => Promise<boolean> {
  return async (space, person) => {
    if (!d.asPerson) throw new Error("access cannot be asked");
    const input = {
      principal: { kind: "person", id: person },
      action: { perm: "access.manage", level: "view" },
      resource: { type: "space", id: space },
    };
    try {
      await d.asPerson(ASKED, input, person);
      return true;
    } catch (e) {
      // refused, or no longer a member, is an answer; anything else is a fault, and the step waits
      if (e instanceof HostError && /^(permission|auth)\./.test(e.error.code)) return false;
      throw e;
    }
  };
}

/**
 * May this person add people to this channel by hand now? The door's own rule for channels.members.add (manage on the channel), and the chat's own answer whether they are in it: managing alone would let in
 * an admin from outside a closed channel. Asked by the server, because most people who may invite may not ask about access themselves.
 * "unseen": the channel is not there for them, or not at all.
 */
export function mayAddToChannelFor(
  d: Pick<PeopleDeps, "access" | "now">,
  inIt: (person: string, r: { type: "channel"; id: string }) => Promise<boolean>,
): (person: string, channelId: string) => Promise<"yes" | "no" | "unseen"> {
  return async (person, channelId) => {
    const resource = { type: "channel" as const, id: channelId };
    const action = { perm: null, level: "manage" as const };
    if (!(await inIt(person, resource))) return "unseen";
    return authorize(d.access(), { principal: person, action, resource, now: d.now() }).effect === "allow" ? "yes" : "no";
  };
}
