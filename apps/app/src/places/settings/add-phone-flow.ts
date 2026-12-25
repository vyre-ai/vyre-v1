// Adding an iPhone, seen from the computer: show a code, wait for the phone, take the two digits it shows. All server calls and every race live here, so the window only draws.
export type Why = "expired" | "wrong_number" | "second_phone" | "cancelled";
export type Phase =
  | { kind: "making" }
  | { kind: "failed" }
  | { kind: "code"; scanId: string; secret: string; expiresAt: number; left: number }
  | {
      kind: "number";
      scanId: string;
      deviceName: string;
      expiresAt: number;
      digits: string;
      sending: boolean;
      error: string;
    }
  | { kind: "in"; deviceName: string }
  | { kind: "ended"; why: Why };

interface Status {
  state: "waiting" | "claimed" | "approved" | "done" | "ended";
  reason?: Why;
  deviceName?: string;
  expiresAt?: number;
}

export type Call = (cap: string, input: unknown) => Promise<unknown>;

/** The phone names itself, so the name is cut short; it is only ever drawn as text. */
const nameOf = (raw: string | undefined): string => (raw ?? "").trim().slice(0, 40) || "Your iPhone";
const secondsLeft = (expiresAt: number, now: number): number => Math.max(0, Math.ceil((expiresAt - now) / 1000));

export class AddPhoneFlow {
  private phase: Phase = { kind: "making" };
  /** Raised by every new code and by closing: an answer that belongs to an older one is dropped. */
  private round = 0;
  private asking = false;
  private readonly listeners = new Set<() => void>();
  private readonly call: Call;
  private readonly now: () => number;
  private readonly nonce: () => string;

  constructor(
    call: Call,
    now: () => number,
    nonce: () => string = () => globalThis.crypto?.randomUUID?.() ?? `at-${now()}`,
  ) {
    this.call = call;
    this.now = now;
    this.nonce = nonce;
  }

  readonly snapshot = (): Phase => this.phase;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private set(phase: Phase): void {
    this.phase = phase;
    for (const l of this.listeners) l();
  }

  async start(): Promise<void> {
    this.set({ kind: "making" });
    await this.newCode();
  }

  /** A fresh code. The one on the screen stays until the new one is here, so the picture never blinks. */
  private async newCode(): Promise<void> {
    const round = ++this.round;
    try {
      const out = (await this.call("identity.scan_start", { idempotencyKey: `scan-${this.nonce()}` })) as {
        scanId: string;
        secret: string;
        expiresAt: number;
      };
      // closed or replaced while the server was answering: the code nobody will see is ended at once
      if (round !== this.round) return void this.cancel(out.scanId);
      this.set({ kind: "code", ...out, left: secondsLeft(out.expiresAt, this.now()) });
    } catch {
      if (round === this.round) this.set({ kind: "failed" });
    }
  }

  /** Once a second while the window is open. */
  async tick(): Promise<void> {
    const at = this.phase;
    if (at.kind !== "code" && at.kind !== "number") return;
    if (at.kind === "code") this.set({ ...at, left: secondsLeft(at.expiresAt, this.now()) });
    if (this.asking || (at.kind === "number" && at.sending)) return;
    this.asking = true;
    const round = this.round;
    try {
      const status = (await this.call("identity.scan_status", { scanId: at.scanId })) as Status;
      if (round === this.round) await this.take(at.scanId, status);
    } catch {
      // one lost answer is nothing; past the end of the code it is dead whatever the server would have said
      if (round === this.round && this.now() >= at.expiresAt)
        this.set(at.kind === "code" ? { kind: "failed" } : { kind: "ended", why: "expired" });
    } finally {
      this.asking = false;
    }
  }

  private async take(scanId: string, status: Status): Promise<void> {
    const at = this.phase;
    if ((at.kind !== "code" && at.kind !== "number") || at.scanId !== scanId) return;
    if (status.state === "waiting") {
      if (at.kind === "code" && this.now() >= at.expiresAt) await this.newCode();
      return;
    }
    if (status.state === "claimed") {
      const expiresAt = status.expiresAt ?? at.expiresAt;
      if (at.kind === "number") this.set({ ...at, expiresAt });
      else
        this.set({
          kind: "number",
          scanId,
          deviceName: nameOf(status.deviceName),
          expiresAt,
          digits: "",
          sending: false,
          error: "",
        });
      return;
    }
    if (status.state === "ended") {
      // a code nobody scanned just runs out: the next one takes its place without a word
      if (at.kind === "code" && status.reason === "expired") return this.newCode();
      return this.set({ kind: "ended", why: status.reason ?? "cancelled" });
    }
    this.set({ kind: "in", deviceName: at.kind === "number" ? at.deviceName : nameOf(status.deviceName) });
  }

  /** The digits as typed. The second one sends them: the computer never knows the right number, the server answers. */
  async type(text: string): Promise<void> {
    const at = this.phase;
    if (at.kind !== "number" || at.sending) return;
    const digits = text.replace(/\D/g, "").slice(0, 2);
    if (digits.length < 2) return this.set({ ...at, digits, error: "" });
    this.set({ ...at, digits, sending: true, error: "" });
    const round = this.round;
    try {
      const out = (await this.call("identity.scan_approve", {
        scanId: at.scanId,
        number: digits,
        idempotencyKey: `scan-ok-${at.scanId}-${digits}`,
      })) as Status;
      if (round !== this.round) return;
      if (out.state === "ended") this.set({ kind: "ended", why: out.reason ?? "cancelled" });
      else this.set({ kind: "in", deviceName: at.deviceName });
    } catch {
      if (round === this.round)
        this.set({ ...at, digits: "", sending: false, error: "That did not send. Type it again." });
    }
  }

  /** The window closed, or the person said it is not them: the code is dead at once. */
  async close(): Promise<void> {
    const at = this.phase;
    this.round++;
    if (at.kind === "code" || at.kind === "number") await this.cancel(at.scanId);
  }

  /** False when the server did not hear it: the code then runs out by itself within a minute. */
  private async cancel(scanId: string): Promise<boolean> {
    try {
      await this.call("identity.scan_cancel", { scanId, idempotencyKey: `scan-end-${scanId}` });
      return true;
    } catch {
      // there is nothing to show in a window that is gone
      return false;
    }
  }
}

/** The text in the picture. The secret sits after the #, which is never sent to a server by a phone that opens it as a link. */
export function scanLink(address: string, secret: string, boxKey?: string): string {
  return `${address.replace(/\/+$/, "")}/#scan=${encodeURIComponent(secret)}${boxKey ? `&box=${boxKey}` : ""}`;
}
