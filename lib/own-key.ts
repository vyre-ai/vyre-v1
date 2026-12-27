// A repeat of a request is answered with what the first one did, and that answer is only for whoever sent the first. Every module that keeps such answers stores them under this key,
// so nobody gets another person's answer, or loses their own request, by using the same key. An agent that works for several people is a different sender for each of them.
export interface Sender {
  principal: { id: string };
  actingFor?: string | undefined;
}

export const ownKey = (ctx: Sender, key: string): string => `${ctx.principal.id} ${ctx.actingFor ?? ""} ${key}`;
