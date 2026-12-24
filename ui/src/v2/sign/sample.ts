// Signing on sample data: a Space that answers like the real one, so the sheet and the line can be tried whole. A name says what goes wrong: "Refused", "Plain" (letterhead missing), "Nomail" (no mailbox).
import { DataError } from "../provider/types.ts";
import type { SampleSet } from "../provider/types.ts";
import type { SignRow } from "./calls.ts";
import type { SendInput } from "./model.ts";

interface Signer {
  index: number;
  name: string;
  email?: string;
  status: string;
  order: number;
  signedAt?: number;
}
type Req = SignRow & { fileId: string; recordId?: string; signers: Signer[]; signedFileId?: string; declinedReason?: string; createdAt: number };

const AT = Date.UTC(2026, 11, 10, 4, 0);
const ANDREA = { name: "Andrea Lindahl", email: "andrea@lindahl.example" };
const ILIAN = { name: "Ilian Ibarra", email: "ilian@northwind.example" };
const req = (id: string, fileId: string, status: string, signers: Signer[], more: Partial<Req> = {}): Req => ({ envelopeId: id, title: "agreement.pdf", status, provider: "vyre", fileId, createdAt: AT, signers, ...more });

const reqs: Req[] = [
  req("env_waiting", "agreement-waiting", "sent", [{ index: 1, ...ANDREA, status: "sent", order: 1 }, { index: 0, ...ILIAN, status: "sent", order: 2 }]),
  req("env_signed", "agreement-signed", "signed", [{ index: 0, ...ANDREA, status: "signed", order: 1, signedAt: AT }], { signedFileId: "fil_signed" }),
  req("env_row", "row-terms", "sent", [{ index: 0, ...ANDREA, status: "sent", order: 1 }], { title: "Terms.pdf", recordId: "northgate" }),
  req("env_row_done", "row-contract", "signed", [{ index: 0, ...ANDREA, status: "signed", order: 1, signedAt: AT }], { title: "Contract.pdf", recordId: "northgate", signedFileId: "row-signed" }),
  req("env_hostile", "agreement-hostile", "declined", [{ index: 0, name: '<img/src=x/onerror="window.__pwn=1">', status: "declined", order: 1 }], { declinedReason: "<script>window.__pwn=1</script>" }),
];
const byId = (id: string): Req => {
  const r = reqs.find((x) => x.envelopeId === id);
  if (!r) throw new DataError("That envelope does not exist.", "validation.not_found");
  return r;
};
const link = (index: number, s: { name: string; email?: string }, n = 1): object => ({ index, name: s.name, ...(s.email ? { email: s.email } : {}), path: `/sign/sample-${index}-${n}` });
const NO_MAILBOX = "This Space has no sending mailbox, so nothing was emailed. Copy each link and send it yourself.";

const send = (i: unknown): unknown => {
  const o = i as SendInput;
  const g = globalThis as { __signTries?: number };
  g.__signTries = (g.__signTries ?? 0) + 1;
  const says = (w: string): boolean => o.signers.some((s) => s.name.includes(w));
  if (says("Refused")) throw new DataError("This file is closed to you.", "authz.denied");
  if (says("Plain") && !o.plainOk) throw new DataError("Letterhead and pictures are missing from this copy.", "validation.precondition_failed");
  const id = `env_${reqs.length}`;
  reqs.unshift(req(id, o.fileId, "sent", o.signers.map((s, index) => ({ ...s, index, status: "sent" })), o.recordId ? { recordId: o.recordId } : {}));
  const emailed = says("Nomail") ? [] : o.signers.filter((s) => s.order === 1 && s.email).map((s) => s.email as string);
  return { envelopeId: id, links: o.signers.map((s, n) => link(n, s)), emailed, ...(emailed.length ? {} : { notice: NO_MAILBOX }) };
};

export const signSample: SampleSet = {
  "sign.list": (i) => {
    const of = i as { fileId?: string; recordId?: string };
    return reqs.filter((r) => (of.fileId ? r.fileId === of.fileId : r.recordId === of.recordId)).map(({ signers: _s, declinedReason: _d, ...row }) => row);
  },
  "sign.status": (i) => {
    const { status, signers, signedFileId, declinedReason } = byId((i as { id: string }).id);
    return { status, signers, sealed: false, ...(signedFileId ? { signedFileId } : {}), ...(declinedReason ? { declinedReason } : {}) };
  },
  "sign.send": send,
  "sign.remind": (i) => {
    const o = i as { envelopeId: string; signer: number };
    const s = byId(o.envelopeId).signers.find((x) => x.index === o.signer);
    if (!s) throw new DataError("That signer is not on this envelope.", "validation.not_found");
    return { link: link(s.index, s, 2), emailed: true };
  },
  "sign.cancel": (i) => {
    const r = byId((i as { envelopeId: string }).envelopeId);
    r.status = "cancelled";
    r.signers.forEach((s) => (s.status = "cancelled"));
    return { cancelled: true };
  },
};
