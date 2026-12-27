// What counts as "held for an agent" in the registry sweeps (tests only). The `when` must be one of the expressions the gate is known to evaluate the right way, matched exactly: a look-alike that merely contains the right words does not count.
export interface GateDef {
  act: string;
  when?: string;
  reason?: string;
}
/** Conditions that hold an agent or automation and let a person's own change through, exactly as written in the manifests. */
export const HOLD_WHENS: ReadonlySet<string> = new Set([
  "actor.kind != 'person'",
  "actor.kind == 'agent'",
  "actor.kind != 'person' and (input.action == 'set' or input.action == 'reset')",
  "sites.ops_gate(input)",
  "runs.ops_gate(input)",
  "runs.budget_raise_gate(input)",
  "sites.run_gate(input)",
  "sites.run_update_gate(input)",
  "mail.smtp_override(input)",
  "settings.agent_changes_held(input)",
  "mail.non_sync_actor(input)",
  "vault.key_host_unapproved(input)",
  "sites.deploy_gate(input)",
  "gate.by_actor(input)",
  "gate.vault_share_by_actor(input)",
  // free only when it carries what the goal owner gave over to the goal and its own chats, read from what is stored (test/goal-gives.test.ts)
  "gate.goal_gives(input)",
  "gate.goal_restarts(input)",
  "gate.after_outside(input)",
  "goals.update_asks(input)",
  "access.share_gives(input)",
  "changesets.agent_or_push(input)",
]);
/** A gate with a known holding condition, or a Gate on every call (any act but "none"). */
export const held = (g: GateDef | undefined): boolean =>
  !!g && (g.when === undefined ? g.act !== "none" : HOLD_WHENS.has(g.when));
