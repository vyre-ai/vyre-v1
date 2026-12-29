// Onboarding flows (owner flowchart, 30 Oct 2026): the steps a person walks in a Personal Space, as the owner of a Team Space, and as a member who joined one.
// Pure data and rules, no screen. Every step can be skipped ("later") and reopened from the Home checklist or the Console. A step passed with "later" counts as passed
// for moving on, never as done, so the rail and the checklist keep showing it.
export type FlowKind = "personal" | "team" | "member";
export type StepState = "open" | "done" | "later";
/** The card a step shows in the chat. The scripted engine and the Assistant both speak through these, so the screen has one set of cards. */
export type CardKind =
  | "connect_ai"
  | "interview"
  | "import_sessions"
  | "local_folders"
  | "chrome"
  | "phone"
  | "first_win"
  | "org"
  | "space_ai"
  | "google_microsoft"
  | "sign_in_domain"
  | "directory"
  | "invites"
  | "agents"
  | "shared_data"
  | "team_win"
  | "computers"
  | "own_data"
  | "apps"
  | "meet_agents"
  | "optional_personal"
  | "bridge_team";

export interface StepDef {
  key: string;
  title: string;
  card: CardKind;
  /** one plain line under the title in the rail */ line: string;
}

const personal: StepDef[] = [
  { key: "ai", title: "Connect your AI", card: "connect_ai", line: "Claude, ChatGPT or a key" },
  { key: "interview", title: "How you work", card: "interview", line: "Three quick ones" },
  { key: "sessions", title: "Bring your sessions", card: "import_sessions", line: "Claude Code and Codex" },
  { key: "folders", title: "Local folders", card: "local_folders", line: "Into Files" },
  { key: "chrome", title: "Chrome extension", card: "chrome", line: "In your browser" },
  { key: "phone", title: "Your phone", card: "phone", line: "Take Vyre with you" },
  { key: "win", title: "First win", card: "first_win", line: "One routine, run now" },
  { key: "team", title: "Add a team", card: "bridge_team", line: "Optional" },
];

const team: StepDef[] = [
  { key: "org", title: "Your organization", card: "org", line: "Name your Space" },
  { key: "space_ai", title: "AI for the Space", card: "space_ai", line: "Yours and a shared key" },
  { key: "workspace", title: "Google or Microsoft", card: "google_microsoft", line: "Mail, calendar, files" },
  { key: "sign_in", title: "Sign in for your domain", card: "sign_in_domain", line: "Same app" },
  { key: "people", title: "Your team", card: "directory", line: "From your directory" },
  { key: "invites", title: "Invites", card: "invites", line: "You approve each" },
  { key: "agents", title: "Agents and computers", card: "agents", line: "Who runs where" },
  { key: "shared", title: "Shared data", card: "shared_data", line: "Drive, sheets, logins" },
  { key: "win", title: "First team win", card: "team_win", line: "One routine, run now" },
];

const member: StepDef[] = [
  { key: "mine", title: "Your mail, calendar, files", card: "own_data", line: "Only yours" },
  { key: "ai", title: "Your AI account", card: "connect_ai", line: "Claude, ChatGPT or a key" },
  { key: "apps", title: "Apps", card: "apps", line: "Desktop, phone, Chrome" },
  { key: "interview", title: "How you work", card: "interview", line: "Three quick ones" },
  { key: "agents", title: "Meet the team's agents", card: "meet_agents", line: "Say hello" },
  { key: "personal", title: "A Personal Space", card: "optional_personal", line: "Optional" },
];

/** Cards nothing is built behind yet (their step would only say "not set up yet"). A step with nothing real in it is not shown, in the rail, the count, the checklist or the end screen. */
export const UNBUILT: ReadonlySet<CardKind> = new Set<CardKind>([
  "agents",
  "shared_data",
  "team_win",
  "optional_personal",
]);
const built = (steps: readonly StepDef[]): readonly StepDef[] => steps.filter((s) => !UNBUILT.has(s.card));
const FLOWS: Record<FlowKind, readonly StepDef[]> = {
  personal: built(personal),
  team: built(team),
  member: built(member),
};
export const stepsOf = (flow: FlowKind): readonly StepDef[] => FLOWS[flow];
export const stepDef = (flow: FlowKind, key: string): StepDef | undefined => FLOWS[flow].find((s) => s.key === key);
export const isStepKey = (flow: FlowKind, key: string): boolean => stepDef(flow, key) !== undefined;

/**
 * The step a caller means when it asks the setup screen to open "ai": the one AI step of this flow, whatever it is called there (a team Space calls it space_ai, a person's own flows call it ai).
 * A key the flow does not have opens the screen on its first step, so a caller never lands on "Name your Space" by asking for the AI card.
 */
export function openKey(flow: FlowKind | null, key: string | undefined): string | null {
  if (!key) return null;
  if (!flow) return key;
  const ai = FLOWS[flow].find((s) => s.card === "space_ai" || s.card === "connect_ai");
  const wanted = key === "ai" && ai ? ai.key : key;
  return isStepKey(flow, wanted) ? wanted : null;
}

export type Progress = Readonly<Record<string, StepState>>;
export const stateOf = (progress: Progress, key: string): StepState => progress[key] ?? "open";

/** The step to open now: the first one still open, else the first one put off. Null when every step is done. */
export function resumeAt(flow: FlowKind, progress: Progress): string | null {
  const steps = FLOWS[flow];
  return (
    steps.find((s) => stateOf(progress, s.key) === "open")?.key ??
    steps.find((s) => stateOf(progress, s.key) === "later")?.key ??
    null
  );
}

/** The step after `key` that is not done, wrapping to a put-off one before it; null when none is left. */
export function nextAfter(flow: FlowKind, progress: Progress, key: string): string | null {
  const steps = FLOWS[flow];
  const at = steps.findIndex((s) => s.key === key);
  const after = steps.slice(at + 1).find((s) => stateOf(progress, s.key) !== "done");
  if (after) return after.key;
  return steps.slice(0, Math.max(at, 0)).find((s) => stateOf(progress, s.key) !== "done")?.key ?? null;
}

export function counts(flow: FlowKind, progress: Progress): { done: number; later: number; total: number } {
  const steps = FLOWS[flow];
  return {
    done: steps.filter((s) => stateOf(progress, s.key) === "done").length,
    later: steps.filter((s) => stateOf(progress, s.key) === "later").length,
    total: steps.length,
  };
}

/** Which flow a person walks: their own Personal Space, the owner of a Team Space, or any other member of one. */
export function flowFor(space: { kind: "personal" | "team" }, isOwner: boolean): FlowKind {
  return space.kind === "personal" ? "personal" : isOwner ? "team" : "member";
}

/** Opens by itself the first time into a Space, for the owner and for a member, until they have seen it once (dismissed) or finished every step. */
export function shouldAutoOpen(flow: FlowKind, progress: Progress, seen: boolean): boolean {
  return !seen && resumeAt(flow, progress) !== null;
}

/** A Space's name as a person reads it: a raw id ("spc_2a7c98c337e1dfd2e05e1aab") is no name, so it reads empty and the screen says "Your Space" instead. Setup never shows an id. */
export function readableName(name: string | null | undefined): string {
  const n = (name ?? "").trim();
  // an id is no name, and neither is "your Space", the stand-in for no name: the name field starts empty rather than with something that is not the Space's name
  return /^[a-z]{2,6}_[0-9a-z]{8,}$/i.test(n) || n === "your Space" ? "" : n;
}
