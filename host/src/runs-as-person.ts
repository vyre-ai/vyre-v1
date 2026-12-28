// The calls an agent asks for that only its person can do, and that run as that person once they said yes: in their own words, or on the card. The module check (askChecks) runs first, as the agent and then as the person.
export const RUNS_AS_PERSON: ReadonlySet<string> = new Set(["vault.letter_logins.save"]);
