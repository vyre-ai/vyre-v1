// What the signing pieces ask of the Space, as typed names mapped to one capability each. A surface that shows them spreads these into its own live.ts, queries.ts and sample.ts.
import type { LiveMaps } from "../provider/types.ts";
import type { Q } from "../library/queries.ts";
import type { SendInput } from "./model.ts";

export type SignQueries = {
  "sign.list": Q<{ fileId?: string; recordId?: string }, SignRow[] | null>;
  "sign.status": Q<{ id: string }, Record<string, unknown> | null>;
  "sign.send": Q<SendInput, unknown>;
  "sign.remind": Q<{ envelopeId: string; signer: number }, unknown>;
  "sign.cancel": Q<{ envelopeId: string }, unknown>;
};

/** A request as the list tells it: no signers, those are in its status. */
export interface SignRow {
  envelopeId: string;
  status: string;
  /** Who runs it: "vyre" is the built-in signing, the only one that takes a reminder. */
  provider?: string;
  [k: string]: unknown;
}

const env = (i: unknown): string => (i as { envelopeId: string }).envelopeId;

export const signMaps: LiveMaps = {
  get: {
    "sign.list": { cap: "esign.list", out: (a) => (a as { envelopes?: SignRow[] }).envelopes ?? [] },
    "sign.status": { cap: "esign.status", input: (i) => ({ envelopeId: (i as { id: string }).id }) },
  },
  act: {
    "sign.send": { cap: "esign.send" },
    // each press is a new reminder with a new link; a cancel is the same act however often it is pressed
    "sign.remind": { cap: "esign.remind", input: (i) => ({ envelopeId: env(i), signer: (i as { signer: number }).signer, idempotencyKey: crypto.randomUUID() }) },
    "sign.cancel": { cap: "esign.cancel", input: (i) => ({ envelopeId: env(i), idempotencyKey: `cancel-${env(i)}` }) },
  },
};
