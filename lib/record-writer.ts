// Who a record write is for. Every module that writes records on somebody's call runs inside this, or the write reads as Vyre's own.
// The shape the record store asks for (kernel RecordWriter). Said again here because lib may not import the kernel; the type check at recordWriter.run holds the two together.
export interface Writer {
  actor: string;
  onBehalf?: string;
  traceId?: string;
  runId?: string;
}

export interface CallerCtx {
  principal?: { id: string } | undefined;
  byAgent?: string | undefined;
  actingFor?: string | undefined;
  trace?: { traceId?: string | undefined } | undefined;
  run?: string | undefined;
}

/**
 * Every write a call makes names who made it, as every other module's events do: the person or agent, the person an agent acts for, the trace and the run (never svc_records).
 * An automation step an agent wrote, and no person said yes to, runs under a person's name: the write names the agent, for that person, as its own write would.
 */
export const writerOf = (ctx: CallerCtx): Writer | null =>
  ctx.principal?.id
    ? {
        actor: ctx.byAgent ?? ctx.principal.id,
        ...(ctx.actingFor !== undefined ? { onBehalf: ctx.actingFor } : ctx.byAgent !== undefined ? { onBehalf: ctx.principal.id } : {}),
        ...(ctx.trace?.traceId !== undefined ? { traceId: ctx.trace.traceId } : {}),
        ...(ctx.run !== undefined ? { runId: ctx.run } : {}),
      }
    : null;
