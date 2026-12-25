// The first screen is a new chat (no Home): the mark and "What are we working on?", the composer, who it starts with, then what needs you (top 3, "N more in Tasks") and what is running. Start typing or
// answer something without going anywhere. With nothing waiting it shows only the composer and what is running; on a first day the setup checklist takes the list's place. Home's Needs you model and actions are
// reused as they are, so a thing decided here is decided everywhere. Until mail, a calendar or a number flows in, the checklist carries an Email and calendar row that opens where they connect.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { ReactElement, ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Avatar, avatarOf } from "../../../../../../ui/src/Avatar/index.tsx";
import { GoalsNow } from "../goals/GoalsList.tsx";
import type { ComposerSend } from "../../../../../../ui/src/Composer/index.tsx";
import type { ChatMode } from "../../../../../../ui/src/Composer/brain.ts";
import { DeferredComposer as Composer } from "../../../../../../ui/src/Composer/Deferred.tsx";
import type { AccessPick } from "../../../../../../ui/src/AccessSheet/index.tsx";
import { WorkingMark } from "../../../../../../ui/src/WorkingMark/index.tsx";
import { sq } from "../../../../../../ui/src/SidePane/host.tsx";
import { useCutTip } from "../../../../../../ui/src/Row/index.tsx";
import type { ShellRuntime } from "../../../shell/providers/runtime.tsx";
import type { CapMap } from "../../../../../../generated/types.ts";
import { useResume } from "../../../onboarding/resume-context.ts";
import { SetupRows, setupNote } from "../../../onboarding/SetupRows.tsx";
import { openOnboarding, watchProgress } from "../../../onboarding/store.ts";
import { readableName } from "../../../onboarding/flow.ts";
import { useHasMailbox, useInboxSources } from "../../../shell/rail/inbox-sources.ts";
import { needsLine, needsRow } from "./needs-row.ts";
import { useAddSheet, runAfterStart } from "../addsheet/index.ts";
import { useAccounts } from "../conversation/brain.tsx";
import { draftOf, scopeOf, setDraft } from "../conversation/drafts.ts";
import { mentionsIn } from "../conversation/model.ts";
import { candidates, composerLists, ownAgent } from "../../../shell/providers/chats-data.ts";
import { NewChatBrain, newChatStrip } from "../conversation/new-chat-brain.tsx";
import type { NewChoice } from "../conversation/new-chat-brain.tsx";
import { commandItems } from "../conversation/commands.ts";
import { postWithFiles, uploadDeps } from "../conversation/actions.ts";
import { each } from "../../../shell/sidebar/model.ts";
import { Glyph } from "../sidebar/parts.tsx";
import { useLive } from "../mounts/live.ts";
import {
  LANDING_NEEDS,
  chatStartInput,
  moreLine,
  realAssistant,
  startFailure,
  workingChats,
  workingLine,
} from "./model.ts";
import { PendingChat } from "./PendingChat.tsx";
import { firstWords, holdPending } from "./pending.ts";
import type { NeedItem, NeedsOut, RecentOut, WithEntry } from "./model.ts";
import { belowPhone } from "../../../../../../ui/src/SidePane/layout.ts";
import { AliveLine } from "../tasks/Living.tsx";

export interface LandingProps {
  rt: ShellRuntime;
  nameOf(id: string): string;
  kindOf(id: string): "agent" | "person";
  openChat(threadId: string): void;
  openTasks(): void;
  openNeed(taskId: string): void;
  openProfile(id: string): void;
  /** A slash command needs a chat: the chat starts and the words wait in its composer. */
  fill(text: string): void;
  newKey(): string;
  say(text: string): void;
  /** A new chat that starts with this agent already picked, the composer ready to type (the agent page's Chat button). */
  startWith?: { id: string; name: string };
  /** Names the tab for the chat that is starting, before the chat has an id. */
  title?(title: string): void;
  /** The phone has no sidebar sheet: its list of chats sits under the first screen. */
  list?: ReactNode;
}

const isAssistant = (rt: ShellRuntime, id: string): boolean => id === rt.assistant.id;

/** A first message on its way: what the key press captured, so a Retry sends the same thing under the same key. */
interface Sent {
  key: string;
  text: string;
  files: ComposerSend["files"];
  title: string;
  lead: WithEntry;
  picked: readonly WithEntry[];
  choice: NewChoice;
  held: readonly AccessPick[];
  phase: "sending" | "failed";
  note?: string;
  since: number;
}

export function Landing(p: LandingProps): ReactElement {
  const { rt } = p;
  const you: WithEntry = useMemo(
    () => ({ id: rt.assistant.id, name: rt.assistant.name, kind: "assistant" }),
    [rt.assistant.id, rt.assistant.name],
  );
  const [picked, setPicked] = useState<readonly WithEntry[]>(() =>
    p.startWith && p.startWith.id !== rt.assistant.id
      ? [{ id: p.startWith.id, name: p.startWith.name, kind: "agent" }]
      : [you],
  );
  // the Assistant is made a moment after the account: when the real one arrives, the one picked is it, not the placeholder the page mounted with
  useEffect(() => {
    setPicked((cur) =>
      cur.some((c) => c.kind === "assistant" && (c.id !== you.id || c.name !== you.name))
        ? cur.map((c) => (c.kind === "assistant" ? you : c))
        : cur,
    );
  }, [you]);
  const [choice, setChoice] = useState<NewChoice>({ mode: "auto" });
  // who @ offers here: the same people and agents as in a chat
  const snap = useSyncExternalStore(rt.principals.subscribe, rt.principals.getSnapshot, rt.principals.getSnapshot);
  const principals = snap.status === "ready" ? snap.data : undefined;
  const mine = useMemo(() => ({ id: rt.assistant.id, name: rt.assistant.name }), [rt.assistant.id, rt.assistant.name]);
  const needs = useLive<NeedsOut>(rt.screens, "tasks.my-work", "needs", { limit: LANDING_NEEDS });
  const recent = useLive<RecentOut>(rt.screens, "chats.sidebar", "recent", { filter: "all" });
  const accounts = useAccounts(rt);
  // a key for everyone counts: the Assistant can run on it, so the line under the composer must not say no AI is connected
  const spaceKey = useSpaceKey(rt);
  const resume = useResume();
  // who it starts with is the one Add people and agents sheet; a chat that does not exist yet takes the picks, and the ones chat.start cannot take are applied once it does
  const [held, setHeld] = useState<readonly AccessPick[]>([]);
  const sheetDeps = useMemo(
    () => ({
      call: rt.call as (cap: string, input: unknown) => Promise<unknown>,
      me: { id: rt.me.id, name: rt.me.name },
      nameOf: p.nameOf,
      newKey: p.newKey,
      toast: p.say,
    }),
    [rt.call, rt.me.id, rt.me.name, p.nameOf, p.newKey, p.say],
  );
  const sheet = useAddSheet(sheetDeps);
  const width = useWindowDimensions().width;
  const data = useMemo(() => ({ call: rt.call as (cap: string, input: unknown) => Promise<unknown> }), [rt.call]);
  const items: readonly NeedItem[] = needs.status === "ready" ? needs.data.items.slice(0, LANDING_NEEDS) : [];
  const total = needs.status === "ready" ? needs.data.total : 0;
  const working = workingChats(recent.status === "ready" ? recent.data : undefined);
  const firstDay = resume !== null && needs.status === "ready" && total === 0 && working.length === 0;
  const hasInbox = useInboxSources(rt.screens, rt.me.id);
  // the member's "your mail, calendar, files are here" row says what is true: it shows only once a mailbox of theirs is connected (a built-in calendar is not their mail)
  const hasMailbox = useHasMailbox(rt.screens);
  const mailRow =
    hasInbox === false ? (
      <SetupLine
        key="mail"
        testID="landing-setup-mail"
        title="Email and calendar"
        sub="Gmail, Outlook or a number"
        done={false}
        open={() => rt.open({ screen: "settings.page", args: { page: "mail" } })}
      />
    ) : null;

  // The first message paints at once (budget: within 100 ms of the key press, on any network): the page shows his words and the working mark from the key press, the chat starts behind them with the key made here,
  // and the tab opens on the chat when it has an id. A failure shows under his message with Retry, which sends the same key, so a lost answer never makes a twin.
  const [sent, setSent] = useState<Sent | null>(null);
  // what is typed here and not sent is kept like any chat's unsent words, one line for each agent a new chat is opened with
  const draftKey = p.startWith ? `new:${p.startWith.id}` : "new";
  const scope = scopeOf(rt.me.id);
  const kept = useMemo(() => draftOf(draftKey, scope), [draftKey, scope]);
  const begin = useCallback(
    async (s: Sent, slash: boolean): Promise<void> => {
      try {
        const assistantId = await realAssistant(rt.assistant.id, (cap, input) => rt.call(cap as never, input as never));
        if (assistantId === null) throw new Error("no assistant yet");
        const c = s.choice;
        const out = await rt.call(
          "chat.start",
          chatStartInput(
            {
              picked: s.picked,
              choice: c,
              text: s.text,
              title: s.title,
              hasFiles: s.files.length > 0,
              slash,
              key: s.key,
            },
            assistantId,
          ) as never,
        );
        const id = (out as CapMap["chat.start"]["out"]).thread.threadId;
        // the chat has the words now, so New chat is empty again; until then they stay kept, so a send that fails loses nothing
        if (draftOf(draftKey, scope).trim() === s.text) setDraft(draftKey, "", scope);
        // what goes in after the chat exists: the mode, files, the people picked that chat.start cannot take. A slash command waits for all of it (its words wait in the chat's composer); a message opens first.
        const after = async (): Promise<void> => {
          if (c.mode !== "auto") await rt.call("threads.set_mode", { threadId: id, mode: c.mode });
          if (s.files.length > 0)
            await postWithFiles(uploadDeps(rt), id, s.text, s.files, `landing:${id}`).catch((e: unknown) =>
              p.say(
                e instanceof Error && /too large|cannot be read|could not be saved/.test(e.message)
                  ? e.message
                  : "The chat started, but the files did not go. Add them in the chat.",
              ),
            );
          const kept = s.held.filter(
            (h) =>
              h.kind === "outside" || h.kind === "new" || h.kind === "guest" || s.picked.some((w) => w.id === h.id),
          );
          if (kept.length > 0) await runAfterStart(sheetDeps, id, kept);
        };
        if (slash) {
          await after().catch(() => {
            throw new Error("start");
          });
          p.fill(s.text);
          p.openChat(id);
          return;
        }
        holdPending(id, { title: s.title, text: s.text, files: s.files.map((f) => f.name), lead: s.lead.name });
        p.openChat(id);
        void after().catch(() =>
          p.say("The chat started, but not everything you picked went in. Check it in the chat."),
        );
      } catch (e: unknown) {
        throw new Error(startFailure(e));
      }
    },
    [rt, p, sheetDeps, draftKey, scope],
  );
  const fail = useCallback(
    (key: string, e: unknown): void =>
      setSent((cur) =>
        cur !== null && cur.key === key
          ? { ...cur, phase: "failed", note: e instanceof Error ? e.message : "Could not start the chat." }
          : cur,
      ),
    [],
  );
  const start = useCallback(
    (payload: ComposerSend): Promise<void> | void => {
      const text = payload.text.trim();
      // files dropped, pasted or picked here go with the first message, the way the chat's own composer sends them
      const files = payload.files;
      const slash = text.startsWith("/") && files.length === 0;
      const title = firstWords(text, files[0]?.name);
      // someone named with @ is in the chat from the start; a named agent answers instead of the Assistant nobody picked
      const named: WithEntry[] = mentionsIn(text, candidates(principals ?? [], rt.me.id, mine))
        .filter((m) => m.id !== you.id && !picked.some((w) => w.id === m.id))
        .map((m) => ({ id: m.id, name: (principals ?? []).find((x) => x.id === m.id)?.name ?? m.id, kind: m.kind }));
      const untouched = picked.length === 1 && picked[0]?.id === you.id;
      const who = untouched && named.some((w) => w.kind === "agent") ? named : [...picked, ...named];
      const s: Sent = {
        key: p.newKey(),
        text,
        files,
        title,
        lead: who.find((w) => w.kind !== "person") ?? you,
        picked: who,
        choice,
        held,
        phase: "sending",
        since: Date.now(),
      };
      // a slash command and a send with nothing in it have no message to show: they wait for the chat, and the composer says if it could not start
      if (slash || title === "") return begin(s, slash);
      p.title?.(title);
      setSent(s);
      begin(s, false).catch((e: unknown) => fail(s.key, e));
    },
    [picked, choice, p, held, begin, fail, you, principals, mine, rt.me.id],
  );
  const retry = useCallback((): void => {
    if (sent === null) return;
    const s = { ...sent, phase: "sending" as const };
    setSent(s);
    begin(s, false).catch((e: unknown) => fail(s.key, e));
  }, [sent, begin, fail]);

  const withSheet = (): void =>
    sheet.pick({
      name: "this new chat",
      onPicks: (picks) => {
        setHeld((cur) => [...cur.filter((c) => !picks.some((n) => n.key === c.key)), ...picks]);
        const entries = picks.flatMap((q): WithEntry[] =>
          q.kind === "agent"
            ? [{ id: q.id, name: q.name, kind: q.assistant === true || isAssistant(rt, q.id) ? "assistant" : "agent" }]
            : q.kind === "person"
              ? [{ id: q.id, name: q.name, kind: "person" }]
              : [],
        );
        if (entries.length > 0)
          setPicked((cur) => [
            ...cur.filter(
              (c) =>
                (c.kind !== "assistant" || entries.some((e) => e.kind === "person")) &&
                !entries.some((e) => e.id === c.id),
            ),
            ...entries,
          ]);
      },
    });
  const extras = held.filter((h) => h.kind === "outside" || h.kind === "new" || h.kind === "guest");

  const lead = picked.find((w) => w.kind !== "person") ?? you;
  const strip = newChatStrip(lead, choice, accounts ?? []);

  if (sent !== null) {
    return (
      <PendingChat
        title={sent.title}
        text={sent.text}
        files={sent.files.map((f) => f.name)}
        lead={sent.lead.name}
        phase={sent.phase}
        {...(rt.turns ? { live: { turns: rt.turns, asker: rt.me.id, since: sent.since } } : {})}
        {...(sent.note ? { note: sent.note } : {})}
        onRetry={retry}
        onDiscard={() => setSent(null)}
      />
    );
  }
  return (
    <ScrollView
      testID="chats-landing"
      style={st.root}
      contentContainerStyle={st.content}
      keyboardShouldPersistTaps="handled"
    >
      <View style={[st.column, belowPhone(width) ? st.columnNarrow : null]}>
        <View style={st.hero}>
          <WorkingMark state="thinking" size={44} testID="landing-mark" />
          <Text accessibilityRole="header" aria-level={1} testID="landing-title" style={st.title}>
            What are we working on?
          </Text>
          {firstDay && accounts !== null && accounts.length > 0 ? (
            // the Assistant's one opening line on a first day, once an AI can answer it (prototype scene personal-4-first-reply)
            <Text testID="landing-opener" style={st.opener}>
              {`Hi ${rt.me.name.split(/\s+/)[0] ?? ""}. Tell me what you do and how you like to work, and I will set things up for you.`}
            </Text>
          ) : null}
        </View>
        <View style={st.composer}>
          <Composer
            testID="composer"
            label="Start a new chat"
            {...(p.startWith ? { autoFocus: true } : {})}
            whoWillAnswer={`${lead.name} will answer`}
            placeholder="Describe it, or type /"
            value={kept}
            onChange={(text) => setDraft(draftKey, text, scope)}
            agents={[strip]}
            lead={lead.name}
            mode={choice.mode}
            onMode={(mode: ChatMode) => setChoice((c) => ({ ...c, mode }))}
            lists={{ ...composerLists(principals ?? [], rt.me.id, ownAgent(rt)), commands: commandItems(undefined) }}
            agentChat
            renderPanel={(agent, close, narrow) => (
              <NewChatBrain
                data={data}
                agent={agent}
                accounts={accounts}
                choice={choice}
                onChoice={setChoice}
                close={close}
                narrow={narrow}
              />
            )}
            panelBelow
            onSubmit={start}
            onInterrupt={start}
          />
        </View>
        {accounts !== null && accounts.length === 0 && !spaceKey ? (
          // said once, calmly, under the composer, with the way in (a person who chose Not now on the AI card)
          <View testID="landing-no-ai" style={st.noAi}>
            <Text style={st.noAiText}>No AI is connected yet.</Text>
            <Pressable role="button" testID="landing-connect-ai" onPress={() => openOnboarding("ai")}>
              <Text style={st.noAiLink}>Connect your AI</Text>
            </Pressable>
          </View>
        ) : null}
        <View testID="landing-with" style={st.with}>
          <Text style={st.withWord}>With</Text>
          {each(picked, (w) => {
            const body = (
              <>
                <Avatar {...avatarOf({ id: w.id, name: w.name, kind: w.kind })} size={18} />
                <Text numberOfLines={1} style={st.chipText}>
                  {w.kind === "person" ? w.name.split(/\s+/)[0] : w.name}
                </Text>
              </>
            );
            // the one who is there when nobody else is picked (the Assistant, in a new chat) stays: it is a name, not a button
            if (picked.length === 1 && w.id === you.id) {
              return (
                <View key={w.id} testID={`with-${w.id}`} style={st.chip}>
                  {body}
                </View>
              );
            }
            return (
              <Pressable
                key={w.id}
                role="button"
                aria-label={`Remove ${w.name}`}
                testID={`with-${w.id}`}
                onPress={() => setPicked((cur) => (cur.length === 1 ? [you] : cur.filter((c) => c.id !== w.id)))}
                style={st.chip}
              >
                {body}
              </Pressable>
            );
          })}
          {each(extras, (h) => (
            <Pressable
              key={h.key}
              role="button"
              aria-label={`Remove ${h.name}`}
              testID={`with-${h.key}`}
              onPress={() => setHeld((cur) => cur.filter((c) => c.key !== h.key))}
              style={st.chip}
            >
              <Avatar name={h.name} seedId={h.id} kind={h.kind === "guest" ? "person" : "agent"} size={18} />
              <Text numberOfLines={1} style={st.chipText}>
                {h.kind === "guest" ? h.name : h.name.split(/\s+/)[0]}
              </Text>
            </Pressable>
          ))}
          <Pressable
            role="button"
            aria-label="Add people and agents"
            testID="with-add"
            style={st.add}
            onPress={withSheet}
          >
            <Glyph name="plus" size={13} />
          </Pressable>
        </View>
        <View testID="landing-below" style={st.below}>
          {firstDay ? (
            <SetupRows
              extra={mailRow}
              company={hasMailbox === true}
              unnamed={readableName(rt.space.name) === ""}
              render={(row, open) => (
                <SetupLine
                  key={row.key}
                  testID={`landing-setup-${row.key}`}
                  title={row.title}
                  sub={setupNote(row)}
                  done={row.state === "done"}
                  open={open}
                />
              )}
              more={(count, open) => (
                <Pressable key="more" role="button" testID="landing-setup-more" onPress={open} style={st.more}>
                  <Text style={st.moreText}>{`${count} more to set up`}</Text>
                </Pressable>
              )}
            />
          ) : belowPhone(width) ? null : ( // the phone's list under this screen has a Tasks section that says the same things: one place, not two
            <>
              <AliveLine
                call={rt.call as (cap: string, input: unknown) => Promise<unknown>}
                now={rt.clock().now}
                rev={String(total)}
                openTask={() => p.openTasks()}
                onChanged={() => undefined}
              />
              {each(items, (n) => (
                <NeedRow key={n.task.id} item={n} {...p} />
              ))}
              {moreLine(total, items.length) ? (
                <Pressable role="button" testID="landing-more" onPress={p.openTasks} style={st.more}>
                  <Text style={st.moreText}>{moreLine(total, items.length)}</Text>
                </Pressable>
              ) : null}
            </>
          )}
          {firstDay ? null : (
            <GoalsNow
              call={rt.call as (cap: string, input: unknown) => Promise<unknown>}
              changes={rt.changes}
              now={rt.clock().now}
              offsetMin={rt.clock().offsetMin}
              me={rt.me.id}
              nameOf={p.nameOf}
              openGoal={(id) => rt.open({ subject: { type: "goal", id } })}
              testID="landing-goals"
            />
          )}
          {each(working, (w) => (
            <Pressable
              key={w.threadId}
              role="button"
              testID={`landing-working-${w.threadId}`}
              aria-label={workingLine(w)}
              onPress={() => p.openChat(w.threadId)}
              style={({ hovered }: { hovered?: boolean }) => [st.work, hovered === true && st.hover]}
            >
              <View style={st.workFaces}>
                {each(w.agents.slice(0, 5), (id) => (
                  <Avatar key={id} name={p.nameOf(id)} seedId={id} kind="agent" size={20} state="working" />
                ))}
              </View>
              <Text numberOfLines={1} style={st.workText}>
                {workingLine(w)}
              </Text>
            </Pressable>
          ))}
        </View>
        {p.list ? (
          <View testID="landing-list" style={st.list}>
            {p.list}
          </View>
        ) : null}
      </View>
      {sheet.element}
    </ScrollView>
  );
}

/** One thing that needs you: who asks, what, and the one action. Open waits on hover. */
function NeedRow({
  item,
  rt,
  nameOf,
  kindOf,
  openNeed,
  openProfile,
  say,
}: { item: NeedItem } & LandingProps): ReactElement {
  const row = needsRow(item, nameOf);
  const [over, setOver] = useState(false);
  const act = (): void => {
    if (!row.inline) {
      openNeed(row.id);
      return;
    }
    void Promise.resolve(rt.call("tasks.act", { taskId: row.id, action: row.actionKey })).then(
      () => say(`${row.actionLabel} · ${row.title}`),
      () => say("Could not do that. Try again."),
    );
  };
  const kind = kindOf(row.requester);
  const sub = needsLine(row, nameOf);
  // the row's text is cut to one line: hovering it gives the whole of it in the app's one tooltip, and opening the row shows it in full in Needs you
  const cut = useCutTip(`${row.title}\n${sub}`);
  return (
    <View
      testID={`landing-need-${row.id}`}
      style={[st.need, over && st.hover]}
      {...sq("row")}
      {...{ onMouseEnter: () => setOver(true), onMouseLeave: () => setOver(false) }}
    >
      <Pressable
        role="button"
        aria-label={`${nameOf(row.requester)}'s profile`}
        testID={`landing-face-${row.id}`}
        onPress={() => openProfile(row.requester)}
      >
        <Avatar {...avatarOf({ id: row.requester, name: nameOf(row.requester), kind })} size={28} state="waiting" />
      </Pressable>
      <Pressable
        role="button"
        aria-label={row.title}
        onPress={() => openNeed(row.id)}
        style={st.needText}
        {...{ onMouseEnter: cut.onMouseEnter, onFocus: cut.onFocus }}
        {...(cut.title !== undefined ? ({ title: cut.title } as object) : {})}
      >
        <Text numberOfLines={1} style={st.needTitle}>
          {row.title}
        </Text>
        <Text numberOfLines={1} style={st.needSub}>
          {sub}
        </Text>
      </Pressable>
      <View style={st.needActs}>
        {over ? (
          <Pressable
            role="button"
            testID={`landing-open-${row.id}`}
            onPress={() => openNeed(row.id)}
            style={st.quietBtn}
            {...sq("row")}
          >
            <Text style={st.quietText}>Open</Text>
          </Pressable>
        ) : null}
        <Pressable role="button" testID={`landing-act-${row.id}`} onPress={act} style={st.primary} {...sq("row")}>
          <Text style={st.primaryText}>{row.actionLabel}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function SetupLine({
  title,
  sub,
  done,
  open,
  testID,
}: {
  title: string;
  sub?: string | undefined;
  done: boolean;
  open: () => void;
  testID?: string;
}): ReactElement {
  return (
    <Pressable
      role="button"
      aria-label={title}
      {...(testID ? { testID } : {})}
      onPress={open}
      style={({ hovered }: { hovered?: boolean }) => [st.need, hovered === true && st.hover]}
    >
      <View style={[st.check, done && st.checkOn]}>
        {done ? <Glyph name="check" size={11} color="var(--accent-ink)" /> : null}
      </View>
      <View style={st.needText}>
        <Text numberOfLines={1} style={st.needTitle}>
          {title}
        </Text>
        {sub ? (
          <Text numberOfLines={1} style={st.needSub}>
            {sub}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, minHeight: 0, backgroundColor: "var(--win)" as string },
  content: { flexGrow: 1, alignItems: "center", paddingTop: 64, paddingBottom: 40, paddingHorizontal: 16 },
  column: { width: "100%", maxWidth: 620 },
  columnNarrow: { maxWidth: 560 },
  hero: { alignItems: "center", marginBottom: 34 },
  noAi: { flexDirection: "row", gap: 6, justifyContent: "center", marginTop: 10 },
  noAiText: { fontSize: 13, color: "var(--ink-3)" as string },
  noAiLink: { fontSize: 13, fontWeight: "500", color: "var(--accent)" as string },
  opener: {
    marginTop: 10,
    maxWidth: 420,
    textAlign: "center",
    fontSize: 14,
    lineHeight: 21,
    color: "var(--ink-3)" as string,
  },
  title: {
    marginTop: 18,
    fontSize: 25,
    lineHeight: 32,
    fontWeight: "600",
    letterSpacing: -0.4,
    color: "var(--ink)" as string,
    textAlign: "center",
  },
  composer: { zIndex: 10 },
  list: { height: 520, marginTop: 18, marginHorizontal: -8 },
  with: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 12,
  },
  withWord: { fontSize: 13, color: "var(--ink-3)" as string, marginRight: 2 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 30,
    paddingLeft: 6,
    paddingRight: 10,
    borderRadius: 15,
    backgroundColor: "var(--sunk)" as string,
    maxWidth: 160,
  },
  chipText: { fontSize: 13, color: "var(--ink-2)" as string, flexShrink: 1 },
  add: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    boxShadow: "inset 0 0 0 1.2px var(--line-2)",
  } as object,
  below: { marginTop: 22 },
  need: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 50,
    paddingVertical: 8,
    paddingHorizontal: 10,
    marginHorizontal: -10,
    borderRadius: 13,
  },
  hover: { backgroundColor: "var(--hover)" as string },
  needText: { flex: 1, minWidth: 0, gap: 1 },
  needTitle: { fontSize: 14.5, lineHeight: 20, color: "var(--ink)" as string },
  needSub: { fontSize: 12.5, lineHeight: 17, color: "var(--ink-3)" as string },
  needActs: { flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 0 },
  primary: {
    height: 30,
    paddingHorizontal: 13,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "var(--accent)" as string,
  },
  primaryText: { fontSize: 13, fontWeight: "600", color: "var(--accent-ink)" as string },
  quietBtn: { height: 30, paddingHorizontal: 9, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  quietText: { fontSize: 13, fontWeight: "500", color: "var(--ink-3)" as string },
  more: { paddingVertical: 8 },
  moreText: { fontSize: 12, color: "var(--ink-3)" as string },
  work: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 10,
    paddingVertical: 6,
    paddingHorizontal: 10,
    marginHorizontal: -10,
    borderRadius: 12,
  },
  workFaces: { flexDirection: "row", gap: 5 },
  workText: { flexShrink: 1, fontSize: 13, color: "var(--ink-3)" as string },
  check: {
    width: 20,
    height: 20,
    marginHorizontal: 4,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    boxShadow: "inset 0 0 0 1.5px var(--line-2)",
  } as object,
  checkOn: { backgroundColor: "var(--accent)" as string, boxShadow: "none" } as object,
});

/** Whether the Space has an AI key for everyone, read again when a setup step changes. */
function useSpaceKey(rt: { call(cap: string, input: unknown): unknown }): boolean {
  const [set, setSet] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => watchProgress(() => setTick((n) => n + 1)), []);
  useEffect(() => {
    let live = true;
    void Promise.resolve(rt.call("providers.space_key.get", {})).then(
      (out) => {
        if (live) setSet((out as { set?: boolean } | undefined)?.set === true);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [rt, tick]);
  return set;
}
