// The first page of Automations wired to the place: the one list of Automations (what needs him, what ran today), the connector offer the server judged finishable, and what each press does.
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import { SIDEBAR, useAutomationsData, useScreenQuery } from "../canvas/data.tsx";
import { firstPage } from "../first/model.ts";
import type { SuggestionIn } from "../first/model.ts";
import type { AutoRow } from "../sidebar/model.ts";
import type { ConnectorOffer } from "../first/offers.ts";
import { RecoveryRequests } from "../operations/StudioViews.tsx";
import { FirstPageView } from "./FirstPageView.tsx";
import { ApprovalCard } from "../approvals/ApprovalCard.tsx";
import { loadApproval } from "../approvals/load.ts";
import { useOpenConnect } from "../../../shell/connect/context.ts";
import { connectNeedOf } from "../clear/model.ts";
import { readinessKey, useReadiness } from "../clear/useReadiness.ts";
import type { ApprovalCard as Card } from "../approvals/model.ts";

interface HomeOut {
  needs: { id: string; automation: string; why: string; at: number; runId?: string }[];
  suggestion?: ConnectorOffer;
  today: { ran: number; failed: { runId: string }[] };
  counts: { total: number; on: number; needYou: number };
}

export function FirstPage({
  onExamples,
  onAllRuns,
  onAsk,
}: {
  onExamples(): void;
  onAllRuns(): void;
  onAsk(): void;
}): ReactElement {
  const data = useAutomationsData();
  const list = useScreenQuery<{ automations: readonly AutoRow[] }>(SIDEBAR, "automations", {});
  const [note, setNote] = useState<string | null>(null);
  const fail = (e: unknown): void => setNote(e instanceof Error ? e.message : "That did not work.");
  // what the page shows is decided on the server and read in one call: what needs the person, at most one suggestion, the Today line, the counts. It is read again whenever the list changes.
  const rows = list.status === "ready" ? list.data.automations : [];
  const signature = rows
    .map((a) => `${a.id}:${a.status}:${a.lastRun?.runId ?? ""}:${a.lastRun?.status ?? ""}:${a.failedRuns}`)
    .join("|");
  const [home, setHome] = useState<HomeOut | null>(null);
  useEffect(() => {
    let live = true;
    void data.call("automations.home", {}).then(
      (out) => live && setHome(out as HomeOut),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [data, signature]);
  // an Automation whose last run waits for an approval and the person may give it: its card, read when the list changes
  const [waiting, setWaiting] = useState<{ id: string; name: string; card: Card }[]>([]);
  // a card the person has answered stays gone: a read that started before the answer and ends after it must not draw the card again (it would stay until the list next changes)
  const answered = useRef<Set<string>>(new Set());
  const waitingRows = rows.filter((a) => a.lastRun?.status === "waiting");
  const waitingKey = waitingRows.map((a) => `${a.id}:${a.lastRun?.runId}`).join("|");
  useEffect(() => {
    let live = true;
    void Promise.all(
      waitingRows.map(async (a) => {
        const card = await loadApproval({
          call: data.call,
          me: data.me.id,
          automationId: a.id,
          runId: a.lastRun!.runId,
        }).catch(() => null);
        return card ? { id: a.id, name: a.name, card } : null;
      }),
    ).then(
      (all) =>
        live &&
        setWaiting(
          all.filter(
            (x): x is { id: string; name: string; card: Card } => x !== null && !answered.current.has(x.card.taskId),
          ),
        ),
    );
    return () => {
      live = false;
    };
    // the rows are read through waitingKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, waitingKey]);
  // what is missing before one can be turned on: its own block under Needs you, each with the one button (the left list says the same on the row)
  const blocked = useReadiness(readinessKey(rows));
  const openConnect = useOpenConnect();
  const notReady = rows.flatMap((a) => {
    const b = blocked.get(a.id);
    return b ? [{ id: a.id, name: a.name, line: b.line, button: b.button }] : [];
  });
  const offers: ConnectorOffer[] = home?.suggestion ? [home.suggestion] : [];
  const [gone, setGone] = useState<readonly string[]>([]);
  const shown = offers.filter((o) => !gone.includes(o.itemId));
  const now = data.clock().now;
  const page = useMemo(() => {
    const suggestions: SuggestionIn[] = shown.map((o) => ({
      id: o.itemId,
      app: { id: o.appName.toLowerCase(), name: o.appName },
      item: o.text,
      mayUse: true,
      knownService: true,
      assistant: "cleared",
    }));
    return firstPage({
      needs: (home?.needs ?? []).map((n) => ({ ...n, fix: { label: "Open it", kind: "see" as const } })),
      suggestions,
      today: { ran: home?.today.ran ?? 0, failed: home?.today.failed ?? [] },
    });
  }, [home, gone]);
  const offerOf = (id: string): ConnectorOffer | undefined => shown.find((o) => o.itemId === id);
  const create = (): void => {
    setNote(null);
    void data.call("automations.create", { name: "New automation" }).then((out) => {
      const id = (out as { automation?: { id?: string } })?.automation?.id;
      if (id) data.nav.openAutomation(id);
    }, fail);
  };
  return (
    <FirstPageView
      page={page}
      blank={home !== null && home.counts.total === 0}
      now={now}
      summary={
        home && home.counts.total > 0
          ? `${home.counts.on === 0 ? "None on" : `${home.counts.on} on`}${home.counts.needYou > 0 ? `, ${home.counts.needYou} ${home.counts.needYou === 1 ? "needs" : "need"} you` : ""}`
          : ""
      }
      onFix={(id) => data.nav.openAutomation(id)}
      notReady={notReady}
      onOpen={(id) => data.nav.openAutomation(id)}
      onReady={(id) => {
        const b = blocked.get(id);
        const need = b ? connectNeedOf(b) : null;
        if (need && openConnect) void openConnect(need).catch(() => null);
        else data.nav.openAutomation(id);
      }}
      onSeeRun={(runId) => data.nav.openRun(runId)}
      onSetUp={(id) => {
        const o = offerOf(id);
        if (!o || !data.nav.setUpConnector) return;
        setNote(null);
        // the session starts first: a setup that cannot start keeps the offer instead of using it up
        void (async () => {
          try {
            await data.nav.setUpConnector!(o);
            await data.call("automations.connector_offer.accept", { itemId: o.itemId });
            setGone((all) => [...all, o.itemId]);
          } catch (e) {
            fail(e);
          }
        })();
      }}
      onNotNow={(id) =>
        void data
          .call("automations.connector_offer.decline", { itemId: id })
          .then(() => setGone((all) => [...all, id]), fail)
      }
      onNew={create}
      onExamples={onExamples}
      onAllRuns={onAllRuns}
      onAsk={onAsk}
      note={note}
      extra={<RecoveryRequests skip={new Set(waiting.map((w) => w.card.taskId))} />}
      {...(waiting.length > 0
        ? {
            approvals: (
              <>
                {/* ui-rows-lint: not a list (cards, each with its own Allow and Deny; no row is selected) */}
                {waiting.map((w) => (
                  <ApprovalCard
                    key={w.card.taskId}
                    card={w.card}
                    automation={w.name}
                    onAnswered={() => {
                      answered.current.add(w.card.taskId);
                      setWaiting((all) => all.filter((x) => x.card.taskId !== w.card.taskId));
                    }}
                  />
                ))}
              </>
            ),
          }
        : {})}
    />
  );
}
