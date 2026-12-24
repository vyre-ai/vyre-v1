// The Space's AI rule: which companies and models may take a chat. An account or a model the rule does not allow never answers, whatever chose it. It is asked while choosing
// (handlers/accounts.ts passes such an account over) and again at the last moment, when an engine session opens (withSpaceRule).
import { sameProviderFamily } from "../../agent/src/accounts/index.ts";
import type { OpenSession } from "../../agent/src/turn-engine/types.ts";

export interface SpaceRule {
  allowedModels?: readonly string[] | undefined;
  allowedProviders?: readonly string[] | undefined;
  labelProviders?: Readonly<Record<string, readonly string[]>> | undefined;
}

export interface Asked {
  /** The chat's label, when it has one. */
  label?: string | undefined;
  /** The model that would answer. Not known yet: leave it out. */
  model?: string | undefined;
  /** Whoever receives the chat, so a router counts as itself. */
  company?: string | undefined;
  /** The model is about to run unnamed: under a list of models that is a no, since it could be any. */
  lastMoment?: boolean | undefined;
}

/** The words a person reads when the rule stops this, or null when it does not. They name what is allowed, never what is blocked. */
export function ruleRefusal(rule: SpaceRule, asked: Asked): string | null {
  const { label, company } = asked;
  const model = asked.model?.replace(/^models\//, "");
  const among = (list: readonly string[]): boolean =>
    company === undefined || list.some((p) => sameProviderFamily(company, p));
  const only = (what: string): string =>
    `This Space's AI rule stops this: ${what}. An admin can change the rule in AI settings.`;
  const companies = rule.allowedProviders ?? [];
  if (companies.length && !among(companies)) return only(`it only allows ${companies.join(", ")}`);
  const forLabel = label === undefined ? undefined : rule.labelProviders?.[label];
  if (forLabel !== undefined && !among(forLabel))
    return only(
      forLabel.length ? `${label} chats only go to ${forLabel.join(", ")}` : `${label} chats go to no AI company`,
    );
  const models = rule.allowedModels ?? [];
  if (models.length && (model === undefined ? asked.lastMoment === true : !models.includes(model)))
    return only(`it only allows these models: ${models.join(", ")}`);
  return null;
}

export const spaceAllows = (rule: SpaceRule, asked: Asked): boolean => ruleRefusal(rule, asked) === null;

const refused = (why: string): Error => Object.assign(new Error(why), { code: "engine.policy_model" });

/** Wraps the opener closest to the engine: every chat, step and job passes here with the account and model it will really use. */
export function withSpaceRule(
  open: OpenSession,
  d: { rule: () => SpaceRule; labelOf: (threadId: string, asker: string) => Promise<string | undefined> },
): OpenSession {
  return async (spec) => {
    const rule = d.rule();
    // a job or a step runs under a made-up id and is no chat; a one-off job says which chats its words came from. A label that cannot be read refuses: it could be one the rule keeps in
    const job = spec.threadId.startsWith("oneshot_");
    const labelled = Object.keys(rule.labelProviders ?? {}).length > 0;
    if (job && labelled && spec.chats === undefined)
      throw refused("This Space's AI rule stops this: Vyre could not tell which chats it reads.");
    const chats = job ? (spec.chats ?? []) : spec.threadId.startsWith("thr_step") ? [] : [spec.threadId];
    const rulefor = (label: string | undefined): string | null =>
      ruleRefusal(rule, { label, model: spec.agent.model, company: spec.account?.provider, lastMoment: true });
    const general = rulefor(undefined);
    if (general !== null) throw refused(general);
    let why: string | null = null;
    const out: string[] = [];
    if (labelled)
      for (const chat of chats) {
        let label: string | undefined;
        try {
          label = await d.labelOf(chat, spec.asker);
        } catch {
          throw refused(
            "This Space's AI rule stops this: Vyre could not check this chat's label. Try again in a moment.",
          );
        }
        const no = rulefor(label);
        if (no !== null) {
          why = no;
          out.push(chat);
        }
      }
    // every refused chat is named, so a job that reads several can leave just those out and ask again
    if (why !== null) throw Object.assign(refused(why), { chats: out });
    return open(spec);
  };
}
