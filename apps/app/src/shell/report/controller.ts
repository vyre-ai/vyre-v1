// The Report a problem sheet's store (spec 5, 3.0). Opening it freezes the capture: the bundle shown in "What is sent" is the bundle Send submits,
// with only the optional note added. Offline, Send queues a pending reports.submit op and the sheet says so; on reconnect the queue sends in order.
import { buildBundle } from "./bundle.ts";
import type { Bundle, ReportContext, SubmitIn } from "./bundle.ts";
import type { Outbox, PendingOp } from "./outbox.ts";
import { previewRows } from "./rows.ts";
import type { PreviewRow } from "./rows.ts";
import type { Snapshot } from "./ring.ts";

export type Policy = "on" | "ask" | "off";
export type Status = "idle" | "sending" | "queued" | "sent" | "error";

export interface SubmitResult {
  reportId: string;
  taskId: string;
  sentToVyre: boolean;
}

export interface ReportDeps {
  snapshot(): Snapshot;
  versions(): Bundle["versions"];
  online(): boolean;
  /** Space policy reports.vyre. */
  policy(): Policy;
  /** Reads the policy from the Space. Asked when the sheet opens, never on a page load. */
  loadPolicy?(): Promise<Policy>;
  /** reports.submit. */
  submit(input: SubmitIn): Promise<SubmitResult>;
  /** reports.send_to_vyre, used when the policy is Ask and the person said yes. */
  sendToVyre?(reportId: string): Promise<{ issueNumber?: number; stored: boolean }>;
  /** The GitHub issue number once the report reached the Vyre team. */
  issueNumber?(reportId: string): Promise<number | undefined>;
  /** A screenshot of this window, stored as a file; returns its id. */
  captureScreenshot?(): Promise<string | undefined>;
  /** The local ring-buffer log, stored as a file; returns its id. */
  uploadLog?(lines: Snapshot["log"]): Promise<string | undefined>;
  placeName(place: string): string;
  windowSize?(): { width: number; height: number };
  outbox: Outbox;
  now?(): number;
  newId?(): string;
}

export interface ReportState {
  open: boolean;
  context: ReportContext;
  note: string;
  expanded: boolean;
  status: Status;
  bundle: Bundle | null;
  redactions: number;
  rows: readonly PreviewRow[];
  policy: Policy;
  /** Policy Ask: the person's choice to also send to the Vyre team. */
  shareWithVyre: boolean;
  /** True only once the report really reached the Vyre team. */
  toVyre: boolean;
  reportId: string | null;
  issueNumber: number | null;
  error: string | null;
  /** Changes waiting in the outbox (title bar: "Offline, N changes waiting"). */
  waiting: number;
}

const EMPTY_CONTEXT: ReportContext = { place: "chats" };

/** What one opening of the sheet gathered. A Send keeps its own, so an answer that comes late never touches a sheet opened after it. */
interface Opening {
  base: { snapshot: Snapshot; versions: Bundle["versions"] };
  pending: Promise<unknown>[];
  policy?: Policy;
  screenshotFileId?: string | undefined;
  clientLogFileId?: string | undefined;
}

export class ReportController {
  private s: ReportState;
  private listeners = new Set<() => void>();
  private opening: Opening | null = null;
  private flushing: Promise<void> | null = null;

  constructor(private readonly deps: ReportDeps) {
    this.s = {
      open: false,
      context: EMPTY_CONTEXT,
      note: "",
      expanded: true,
      status: "idle",
      bundle: null,
      redactions: 0,
      rows: [],
      policy: deps.policy(),
      shareWithVyre: false,
      toVyre: false,
      reportId: null,
      issueNumber: null,
      error: null,
      waiting: deps.outbox.list().length,
    };
  }

  getState = (): ReportState => this.s;
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private emit(): void {
    for (const l of this.listeners) l();
  }
  private set(p: Partial<ReportState>): void {
    this.s = { ...this.s, ...p };
  }

  /** Cmd-Shift-/, the Help menu, a right-click menu's last item, or a "Report a problem" button on an error. */
  open(context: ReportContext = EMPTY_CONTEXT): void {
    // Freeze what is captured now: the screenshot of the window as it is under the sheet, the rings as they are at this moment.
    const mine: Opening = { base: { snapshot: this.deps.snapshot(), versions: this.deps.versions() }, pending: [] };
    this.opening = mine;
    const late = () => {
      if (this.opening !== mine) return;
      this.rebuild();
      this.emit();
    };
    this.set({
      open: true,
      context,
      note: "",
      expanded: true,
      status: "idle",
      reportId: null,
      issueNumber: null,
      error: null,
      policy: this.deps.policy(),
      shareWithVyre: false,
      toVyre: false,
      waiting: this.deps.outbox.list().length,
    });
    this.rebuild();
    if (this.deps.loadPolicy) {
      mine.pending.push(
        this.deps.loadPolicy().then(
          (policy) => {
            mine.policy = policy;
            if (this.opening !== mine) return;
            this.set({ policy });
            this.emit();
          },
          () => undefined,
        ),
      );
    }
    if (this.deps.captureScreenshot) {
      mine.pending.push(
        this.deps.captureScreenshot().then(
          (id) => {
            mine.screenshotFileId = id;
            late();
          },
          () => undefined,
        ),
      );
    }
    if (this.deps.uploadLog) {
      mine.pending.push(
        this.deps.uploadLog(mine.base.snapshot.log).then(
          (id) => {
            mine.clientLogFileId = id;
            late();
          },
          () => undefined,
        ),
      );
    }
    this.emit();
    this.retry();
  }

  /** Kept reports are tried again whenever there is a sign the server answers, not only when the connection comes back. */
  private retry(): void {
    if (this.deps.outbox.list().length && this.deps.online()) void this.reconnect();
  }

  private build(o: Opening, context: ReportContext, note: string): ReturnType<typeof buildBundle> {
    return buildBundle({
      context,
      snapshot: o.base.snapshot,
      versions: o.base.versions,
      note,
      ...(o.screenshotFileId ? { screenshotFileId: o.screenshotFileId } : {}),
      ...(o.clientLogFileId ? { clientLogFileId: o.clientLogFileId } : {}),
    });
  }

  private rebuild(): void {
    if (!this.opening) return;
    const built = this.build(this.opening, this.s.context, this.s.note);
    const win = this.deps.windowSize?.() ?? null;
    this.set({
      bundle: built.bundle,
      redactions: built.redactions,
      rows: previewRows(built.bundle, this.deps.placeName(this.s.context.place), win),
    });
  }

  setNote(note: string): void {
    this.set({ note: note.slice(0, 500) });
    this.rebuild();
    this.emit();
  }
  toggleExpanded(): void {
    this.set({ expanded: !this.s.expanded });
    this.emit();
  }
  setShare(v: boolean): void {
    this.set({ shareWithVyre: v });
    this.emit();
  }

  async send(): Promise<void> {
    const mine = this.opening;
    if (!mine || !this.s.open || !this.s.bundle || this.s.status === "sending") return;
    // the words, the box and what the sheet said, as they were at the press: what loads or is opened after it changes none of them
    const { context, note, shareWithVyre } = this.s;
    const shown = this.s.policy;
    const saidLeaves = this.leaves();
    const show = (p: Partial<ReportState>): void => {
      if (this.opening === mine) this.set(p);
      this.emit();
    };
    show({ status: "sending", error: null }); // at the first press, so a second one while something still loads files nothing
    await Promise.allSettled(mine.pending);
    const bundle = this.build(mine, context, note).bundle;
    const policy = mine.policy ?? shown;
    const now = this.deps.now?.() ?? Date.now();
    const idem = `rpt_${this.deps.newId?.() ?? `${now.toString(36)}${Math.random().toString(36).slice(2, 8)}`}`;
    // it leaves only if the sheet said so and it still may: a setting that changed meanwhile must not send it
    const goes = saidLeaves && (policy === "on" || (policy === "ask" && shareWithVyre));
    const input: SubmitIn = { bundle, idempotencyKey: idem, ...(goes ? {} : { keepHere: true }) };
    const share = goes && policy === "ask";
    const keep = (): void => {
      const op: PendingOp = { id: idem, cap: "reports.submit", input, traceId: bundle.traceIds.at(-1) ?? null, at: now, share };
      this.deps.outbox.enqueue(op);
      this.set({ waiting: this.deps.outbox.list().length });
    };
    if (!this.deps.online()) {
      keep();
      show({ status: "queued", reportId: null, bundle });
      return;
    }
    try {
      const res = await this.deps.submit(input);
      const sent = await this.afterSubmit(res, share);
      show({ status: "sent", reportId: res.reportId, ...sent });
      this.retry();
    } catch (e) {
      // nobody is looking at this sheet any more, so the report waits with the offline ones instead of being lost without a word
      if (this.opening !== mine || !this.s.open) keep();
      show({ status: "error", error: e instanceof Error ? e.message : String(e) });
    }
  }

  /** The report is saved by now, so a send to the Vyre team that fails is not a failed Send: it only means the team does not have it. */
  private async afterSubmit(res: SubmitResult, share: boolean): Promise<{ toVyre: boolean; issueNumber: number | null }> {
    if (share && !res.sentToVyre && this.deps.sendToVyre) {
      const out = await this.deps.sendToVyre(res.reportId).catch(() => ({ stored: false, issueNumber: undefined }));
      return { toVyre: out.stored, issueNumber: out.issueNumber ?? null };
    }
    if (!res.sentToVyre) return { toVyre: false, issueNumber: null };
    // The number is only shown; without it the screen still says the team has the report.
    const found = await this.deps
      .issueNumber?.(res.reportId)
      .then((n) => ({ issueNumber: n }))
      .catch(() => ({ issueNumber: undefined }));
    return { toVyre: true, issueNumber: found?.issueNumber ?? null };
  }

  /** The connection came back: send what queued, oldest first, with the bundles as they were. One that fails is kept and does not hold back the ones after it. */
  reconnect(): Promise<void> {
    if (this.flushing) return this.flushing;
    this.flushing = (async () => {
      for (const op of this.deps.outbox.list()) {
        try {
          const res = await this.deps.submit(op.input);
          this.deps.outbox.remove(op.id);
          const sent = await this.afterSubmit(res, op.share === true);
          if (this.s.open && this.s.status === "queued" && this.s.bundle === op.input.bundle)
            this.set({ status: "sent", reportId: res.reportId, ...sent });
        } catch {
          // it stays in the list for the next try
        }
      }
      this.set({ waiting: this.deps.outbox.list().length });
      this.emit();
    })().finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  /** Esc, a press outside, Cancel or Done. */
  close(): void {
    if (!this.s.open) return;
    this.set({ open: false });
    this.emit();
  }

  /** The text beside "Sent": who has it. */
  destination(): string {
    return this.s.toVyre ? "the Vyre team and your admins have it" : "your admins have it";
  }

  private leaves(): boolean {
    return this.s.policy === "on" || (this.s.policy === "ask" && this.s.shareWithVyre);
  }

  /** The line above Send: where the report will go. */
  goesTo(): string {
    return this.leaves() ? "Goes to your admins. It is also sent to the Vyre team if they can be reached now, with what you write." : "Goes to your admins.";
  }

  /** The line under "Sent". A reply is promised only when the Vyre team has the report. */
  afterSend(): string | null {
    if (this.s.toVyre) return "You will get a reply in your Inbox when it is fixed.";
    return this.leaves() ? "It has not reached the Vyre team." : null;
  }
}
