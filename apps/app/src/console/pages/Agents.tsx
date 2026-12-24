import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { Text, View, useWindowDimensions } from "react-native";
import type { CapMap } from "../../../../../generated/types.ts";
import { Row } from "../../../../../ui/src/Row/index.tsx";
import { InlineConfirm } from "../../../../../ui/src/InlineConfirm/index.tsx";
import { ObjectPage, ObjectSection, withBaseTabs } from "../../../../../ui/src/ObjectPage/index.tsx";
import { Dialog } from "../../../../../ui/src/Dialog/index.tsx";
import { Avatar } from "../../../../../ui/src/Avatar/index.tsx";
import { Empty, Group, Lead, Section, StatusLabel } from "../shell/ui.tsx";
import { useConsoleData } from "../shell/data.tsx";
import { ObjectList } from "../objects/ObjectList.tsx";
import type { ObjectListRow } from "../objects/ObjectList.tsx";
import {
  Actions,
  Button,
  TextBox,
  FormSheet,
  ModelSelect,
  Note,
  Stepper,
  ReadState,
  Select,
  attempt,
  useAction,
  useRead,
} from "./shared.tsx";

import { TemplateFiles } from "./TemplateFiles.tsx";
import { connectedNote } from "./connected-model.ts";
import { CAP_OPTIONS, PAUSE_NOTE, PEOPLE_FOOT, capKey, micros, spendPct, summaryNote } from "./people-agents-model.ts";
import { isPhoneWidth } from "../../../../../ui/src/SidePane/layout.ts";
import { permissionLines, roleWords } from "./access-words.ts";
import { useShareSheet } from "../../share/useShareSheet.tsx";

type Agents = CapMap["agents.list"]["out"];
const PROVIDERS = [
  { key: "anthropic", title: "Anthropic" },
  { key: "openai", title: "OpenAI" },
  { key: "google", title: "Google" },
  { key: "other", title: "Other" },
];
export const providerTitle = (key: string): string =>
  PROVIDERS.find((p) => p.key === key)?.title ?? `${key[0]?.toUpperCase() ?? ""}${key.slice(1)}`;
const cap1 = (text: string): string => `${text[0]?.toUpperCase() ?? ""}${text.slice(1)}`;
const csv = (text: string): string[] => [
  ...new Set(
    text
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean),
  ),
];
/** The patch for an Edit: only what changed, so an untouched field is never rewritten. */
export function agentPatch(
  agent: {
    name: string;
    role?: string | undefined;
    model?: string | undefined;
    fallbackModel?: string | undefined;
    accountPolicy: string;
    accountKey?: string | undefined;
    toolsAllowed: readonly string[];
    toolsDenied: readonly string[];
  },
  edit: {
    name: string;
    role: string;
    model: string;
    fallback: string;
    accountPolicy: string;
    accountKey: string;
    allowed: string;
    denied: string;
  },
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (edit.name.trim() !== agent.name) out["name"] = edit.name.trim();
  if (edit.role.trim() !== (agent.role ?? "")) out["role"] = edit.role.trim();
  if (edit.model.trim() !== (agent.model ?? "")) out["model"] = edit.model.trim();
  if (edit.fallback.trim() !== (agent.fallbackModel ?? "")) out["fallbackModel"] = edit.fallback.trim();
  if (edit.accountPolicy !== agent.accountPolicy) out["accountPolicy"] = edit.accountPolicy;
  if (edit.accountPolicy === "key" && edit.accountKey.trim() !== (agent.accountKey ?? ""))
    out["accountKey"] = edit.accountKey.trim();
  const allowed = csv(edit.allowed),
    denied = csv(edit.denied);
  if (allowed.join(",") !== agent.toolsAllowed.join(",")) out["toolsAllowed"] = allowed;
  if (denied.join(",") !== agent.toolsDenied.join(",")) out["toolsDenied"] = denied;
  return out;
}
type Agent = Agents["agents"][number];
export function AgentsRegister({ initialAgentId = null }: { initialAgentId?: string | null } = {}): ReactElement {
  const list = useRead<Agents>("agents.list", {});
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [newModel, setNewModel] = useState("");
  const [creating, setCreating] = useState(false);
  const [trashed, setTrashed] = useState<{ agentId: string; name: string }[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(initialAgentId);
  const [filters, setFilters] = useState<ReadonlySet<string>>(new Set());
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [bulkConfirm, setBulkConfirm] = useState(false);
  const action = useAction(list.refresh);
  const [listNote, setListNote] = useState("");
  const consoleData = useConsoleData();
  const shareSeq = useRef(0);
  const share = useShareSheet({
    call: consoleData.call,
    me: { id: consoleData.me.id, name: consoleData.me.name },
    nameOf: (id) => consoleData.agentName?.(id) ?? consoleData.name(id),
    spaceName: consoleData.space.name,
    newKey: () => `console-share-${++shareSeq.current}`,
    toast: setListNote,
  });
  if (!list.data) return <ReadState error={list.error} retry={list.refresh} />;
  const selected = list.data.agents.find((agent) => agent.agentId === selectedId) ?? null;
  if (selected)
    return (
      <AgentObject
        key={selected.agentId}
        agent={selected}
        busy={action.busy}
        note={action.note}
        onBack={() => setSelectedId(null)}
        onRun={action.run}
        onDeleted={(deleted) => setTrashed((current) => [...current, deleted])}
      />
    );
  const rows: ObjectListRow<Agent>[] = list.data.agents.map((agent) => ({
    id: agent.agentId,
    title: agent.name,
    note: `${agent.role ?? "No role line"} · ${agent.hasComputer ? "Computer" : "No computer"}${agent.kind === "assistant" || agent.runtime === "outside" ? " · Only you" : ""}`,
    leading: (
      <Lead>
        <Avatar name={agent.name} seedId={agent.agentId} kind="agent" size={26} />
      </Lead>
    ),
    trailing: <StatusLabel status={agent.status} />,
    search: `${agent.ownerId} ${agent.folderId} ${agent.model ?? ""}`,
    filters: [agent.status, ...(agent.hasComputer ? ["computer"] : [])],
    value: agent,
    actions: [
      { label: "Open", onSelect: () => setSelectedId(agent.agentId) },
      ...(agent.kind === "assistant" || agent.runtime === "outside"
        ? []
        : [
            {
              label: "Share",
              onSelect: () =>
                share.open({ resourceType: "agent", resourceId: agent.agentId, itemType: "agent", name: agent.name }),
            },
          ]),
      {
        label: agent.status === "paused" ? "Resume agent" : "Pause agent",
        onSelect: () =>
          void action.run(
            agent.status === "paused" ? "agents.resume" : "agents.pause",
            { agentId: agent.agentId },
            agent.status === "paused" ? "Agent resumed" : "Agent paused",
          ),
      },
      { separator: true },
      {
        label: "Delete agent",
        danger: true,
        onSelect: () => {
          setPicked(new Set([agent.agentId]));
          setBulkConfirm(true);
        },
      },
    ],
  }));
  const deletePicked = async (): Promise<void> => {
    for (const agentId of picked) {
      const out = await action.run("agents.delete", { agentId }, "Agent moved to Trash");
      if (out === undefined) return;
      setPicked((current) => {
        const next = new Set(current);
        next.delete(agentId);
        return next;
      }); // a retry after a failure starts from what is left
      setTrashed((current) => [
        ...current,
        { agentId, name: list.data!.agents.find((a) => a.agentId === agentId)?.name ?? "Agent" },
      ]);
    }
    setPicked(new Set());
    setBulkConfirm(false);
  };
  return (
    <View testID="console-agents">
      <Section
        title="Space agents"
        count={rows.length}
        {...({} as object)}
        right={<Button label="New agent" testID="agent-new" onPress={() => setCreating(true)} />}
      >
        <ObjectList
          rows={rows}
          selectedId={null}
          onOpen={(row) => setSelectedId(row.id)}
          filters={[
            { id: "awake", label: "Awake" },
            { id: "working", label: "Working" },
            { id: "asleep", label: "Asleep" },
            { id: "paused", label: "Paused" },
            { id: "computer", label: "Has computer" },
          ]}
          activeFilters={filters}
          onFilters={setFilters}
          picked={picked}
          onPicked={setPicked}
          bulkActions={[{ label: "Delete selected…", danger: true, onSelect: () => setBulkConfirm(true) }]}
          empty="No agents yet."
          testID="agents-object-list"
        />
      </Section>
      {bulkConfirm ? (
        <InlineConfirm
          question={"Delete selected agents?"}
          note={
            <>
              {picked.size} agent{picked.size === 1 ? "" : "s"} will move to Trash and stop working.
            </>
          }
          confirmLabel="Confirm deletion"
          disabled={action.busy || picked.size === 0}
          onConfirm={() => deletePicked()}
          onCancel={() => setBulkConfirm(false)}
        />
      ) : null}
      {creating ? (
        <FormSheet
          title="New agent"
          testID="agent-new-sheet"
          onClose={() => setCreating(false)}
          disabled={!name.trim() || action.busy}
          why={!name.trim() ? "Name the agent first" : undefined}
          onSubmit={() =>
            void action
              .run(
                "agents.create",
                {
                  name: name.trim(),
                  ...(role.trim() ? { role: role.trim() } : {}),
                  ...(newModel.trim() ? { model: newModel.trim() } : {}),
                  idempotencyKey: attempt(),
                },
                "Agent created",
              )
              .then((out) => {
                if (out) {
                  setName("");
                  setRole("");
                  setNewModel("");
                  setCreating(false);
                }
              })
          }
        >
          <TextBox label="Name" testID="agent-name" value={name} onChange={setName} />
          <TextBox label="Role line" value={role} onChange={setRole} />
          <ModelSelect label="Model" value={newModel} onChange={setNewModel} />
        </FormSheet>
      ) : null}
      <PeoplesAgents />
      {trashed.length ? (
        <Section title="Moved to Trash">
          <Group>
            {trashed.map((t) => (
              <Row
                key={t.agentId}
                id={`agent-trashed-${t.agentId}`}
                title={t.name}
                note="Stopped and moved to Trash"
                trailing={
                  <Button
                    label="Undo"
                    testID={`agent-undo-${t.agentId}`}
                    disabled={action.busy}
                    onPress={() =>
                      void action.run("agents.restore", { agentId: t.agentId }, "Agent restored").then((out) => {
                        if (out) setTrashed((current) => current.filter((x) => x.agentId !== t.agentId));
                      })
                    }
                  />
                }
              />
            ))}
          </Group>
        </Section>
      ) : null}
      {action.note ? <Note>{action.note}</Note> : null}
      {listNote ? <Note>{listNote}</Note> : null}
      {share.element}
    </View>
  );
}

/**
 * People's own agents: one row per person whose agents you cannot see, with the count, the spend against the cap, a Spend cap and Pause all. Never a name, an instruction or a chat: agents.people_summary
 * does not carry them. A person's own agents are in the list above, in full, to them.
 */
export function PeoplesAgents(): ReactElement | null {
  const consoleData = useConsoleData();
  const read = useRead<CapMap["agents.people_summary"]["out"]>("agents.people_summary", {});
  const action = useAction(read.refresh);
  const [confirm, setConfirm] = useState<string | null>(null);
  const winW = useWindowDimensions().width;
  const narrow = isPhoneWidth(winW);
  if (!read.data || read.data.people.length === 0) return null;
  return (
    <Section title="People's own agents" count={read.data.people.length} testID="people-agents">
      <Group>
        {/* ui-rows-lint: not a list (each person is a ui/Row, wrapped with the pause confirmation that can open under it) */}
        {read.data.people.map((p) => {
          const name = consoleData.name(p.personId);
          return (
            <View key={p.personId}>
              <Row
                id={`person-agents-${p.personId}`}
                title={name}
                note={summaryNote(p)}
                tall
                leading={
                  <Lead>
                    <Avatar name={name} size={26} />
                  </Lead>
                }
                {...(narrow
                  ? {}
                  : {
                      trailing: (
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                          <Select
                            label={`Spend cap for ${name}`}
                            value={capKey(p)}
                            options={CAP_OPTIONS}
                            disabled={action.busy}
                            onChange={(v) =>
                              void action.run(
                                "engine.spend.caps.set",
                                {
                                  scope: "person",
                                  scopeId: p.personId,
                                  caps: { monthMicros: Number(v) ? micros(Number(v)) : undefined },
                                },
                                `${name}: spend cap ${Number(v) ? `$${v}` : "removed"}`,
                              )
                            }
                          />
                          <Button
                            label={p.paused ? "Resume all" : "Pause all"}
                            testID={`person-pause-${p.personId}`}
                            disabled={action.busy}
                            onPress={() => {
                              if (p.paused)
                                void action.run(
                                  "agents.pause_person",
                                  { personId: p.personId, paused: false },
                                  `${name}'s agents are running again`,
                                );
                              else setConfirm(p.personId);
                            }}
                          />
                        </View>
                      ),
                    })}
              />
              {narrow ? (
                <View
                  style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 48, paddingBottom: 10 }}
                  testID={`person-controls-${p.personId}`}
                >
                  <Select
                    label={`Spend cap for ${name}`}
                    value={capKey(p)}
                    options={CAP_OPTIONS}
                    disabled={action.busy}
                    onChange={(v) =>
                      void action.run(
                        "engine.spend.caps.set",
                        {
                          scope: "person",
                          scopeId: p.personId,
                          caps: { monthMicros: Number(v) ? micros(Number(v)) : undefined },
                        },
                        `${name}: spend cap ${Number(v) ? `$${v}` : "removed"}`,
                      )
                    }
                  />
                  <Button
                    label={p.paused ? "Resume all" : "Pause all"}
                    testID={`person-pause-${p.personId}`}
                    disabled={action.busy}
                    onPress={() => {
                      if (p.paused)
                        void action.run(
                          "agents.pause_person",
                          { personId: p.personId, paused: false },
                          `${name}'s agents are running again`,
                        );
                      else setConfirm(p.personId);
                    }}
                  />
                </View>
              ) : null}
              {confirm === p.personId ? (
                <>
                  <InlineConfirm
                    question={<>{PAUSE_NOTE(name)}</>}
                    confirmLabel="Pause all"
                    disabled={action.busy}
                    confirmTestID="person-pause-yes"
                    cancelTestID="person-pause-cancel"
                    onConfirm={() =>
                      action
                        .run(
                          "agents.pause_person",
                          { personId: p.personId, paused: true },
                          `${name} was told. Their agents are paused`,
                        )
                        .then(() => setConfirm(null))
                    }
                    onCancel={() => setConfirm(null)}
                  />
                </>
              ) : null}
            </View>
          );
        })}
      </Group>
      <Note>{PEOPLE_FOOT}</Note>
      {action.note ? <Note>{action.note}</Note> : null}
    </Section>
  );
}

function AgentObject({
  agent,
  busy,
  note,
  onBack,
  onRun,
  onDeleted,
}: {
  agent: Agent;
  busy: boolean;
  note: string;
  onBack: () => void;
  onDeleted: (agent: { agentId: string; name: string }) => void;
  onRun: <T>(
    cap: string,
    input: unknown,
    success: string | ((out: T) => string | Promise<string>),
  ) => Promise<T | undefined>;
}): ReactElement {
  const consoleData = useConsoleData();
  const [tab, setTab] = useState("overview");
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(agent.name);
  const [role, setRole] = useState(agent.role ?? "");
  const [model, setModel] = useState(agent.model ?? "");
  const [fallback, setFallback] = useState(agent.fallbackModel ?? "");
  const [accountPolicy, setAccountPolicy] = useState<string>(agent.accountPolicy);
  const [accountKey, setAccountKey] = useState(agent.accountKey ?? "");
  const [allowed, setAllowed] = useState(agent.toolsAllowed.join(", "));
  const [denied, setDenied] = useState(agent.toolsDenied.join(", "));
  const [newOwner, setNewOwner] = useState("");
  const [handover, setHandover] = useState(false);
  const [pauseReason, setPauseReason] = useState("");
  const [pausing, setPausing] = useState(false);
  // the sheet covers the page's note, so after a press on Save it says why nothing was saved
  const [tried, setTried] = useState(false);
  const seq = useRef(0);
  const share = useShareSheet({
    call: consoleData.call,
    me: { id: consoleData.me.id, name: consoleData.me.name },
    nameOf: (id) => consoleData.agentName?.(id) ?? consoleData.name(id),
    spaceName: consoleData.space.name,
    newKey: () => `console-share-${agent.agentId}-${++seq.current}`,
    toast: (text) => setShareNote(text),
  });
  const [shareNote, setShareNote] = useState("");
  const roles = useRead<CapMap["access.roles.list"]["out"]>("access.roles.list", {});
  const people = useRead<CapMap["access.principals.list"]["out"]>(
    "access.principals.list",
    { kind: "person", status: "active" },
    { enabled: editing },
  );
  const effective = useRead<CapMap["access.principals.effective"]["out"]>("access.principals.effective", {
    principal: { kind: "agent", id: agent.agentId },
  });
  const activity = useRead<CapMap["audit.list"]["out"]>("audit.list", {
    resource: { type: "agent", id: agent.agentId },
    limit: 50,
  });
  const run = (id: string): void | Promise<boolean> => {
    if (id === "edit") {
      setEditing(true);
      return;
    }
    if (id === "share") {
      share.open({ resourceType: "agent", resourceId: agent.agentId, itemType: "agent", name: agent.name });
      return;
    }
    if (id === "pause" && agent.status !== "paused") {
      setPausing(true);
      return;
    }
    if (id === "pause" || id === "pause-confirm")
      return onRun(
        agent.status === "paused" ? "agents.resume" : "agents.pause",
        {
          agentId: agent.agentId,
          ...(agent.status !== "paused" && pauseReason.trim() ? { reason: pauseReason.trim() } : {}),
        },
        agent.status === "paused" ? "Agent resumed" : "Agent paused",
      ).then((out) => out !== undefined);
    if (id === "delete")
      return onRun("agents.delete", { agentId: agent.agentId }, "Agent moved to Trash").then((out) => {
        if (out !== undefined) {
          onDeleted({ agentId: agent.agentId, name: agent.name });
          onBack();
        }
        return out !== undefined;
      });
  };
  const ownerName = consoleData.name(agent.ownerId);
  const body =
    tab === "access" ? (
      <ObjectSection title="Effective access" count={effective.data?.permissions.length ?? 0}>
        {effective.data ? (
          <>
            <Row id="agent-roles" title="Role" note={roleWords(effective.data.roles, roles.data?.roles) || "No role"} />
            {permissionLines(effective.data.permissions).flatMap((a) =>
              a.lines.map((line) => (
                <Row key={`${a.area}:${line}`} id={`agent-can-${a.area}-${line}`} title={line} note={a.title} />
              )),
            )}
            {effective.data.permissions.length === 0 ? (
              <Row id="agent-permissions" title="Nothing yet" note="Its role gives it no permissions" />
            ) : null}
          </>
        ) : (
          <ReadState error={effective.error} retry={effective.refresh} />
        )}
      </ObjectSection>
    ) : tab === "activity" ? (
      <ObjectSection title="Activity" count={activity.data?.rows.length ?? 0}>
        {activity.data ? (
          activity.data.rows.length ? (
            activity.data.rows.map((row) => (
              <Row
                key={row.id}
                id={`agent-activity-${row.id}`}
                title={row.action}
                note={`${row.class} · ${new Date(row.at).toLocaleString()}`}
              />
            ))
          ) : (
            <Empty icon="doc">No recorded activity for this agent</Empty>
          )
        ) : (
          <ReadState error={activity.error} retry={activity.refresh} />
        )}
      </ObjectSection>
    ) : tab === "configuration" ? (
      <ObjectSection title="Configuration" testID="agent-configuration">
        <Row id="agent-model" title="Model" note={agent.model ?? "Space default"} />
        <Row id="agent-fallback" title="Fallback model" note={agent.fallbackModel ?? "None"} />
        <Row
          id="agent-account"
          title="Account"
          note={
            agent.accountPolicy === "key"
              ? `A shared key: ${agent.accountKey ?? "none chosen"}`
              : "Each turn runs on the account of the person asking"
          }
        />
        <Row
          id="agent-tools-allowed"
          title="Tools allowed"
          note={agent.toolsAllowed.join(", ") || "Everything the role allows"}
        />
        <Row id="agent-tools-denied" title="Tools denied" note={agent.toolsDenied.join(", ") || "None"} />
        <Row id="agent-capture" title="Capture" note={agent.captureMode} />
      </ObjectSection>
    ) : (
      <ObjectSection title="Overview" testID="agent-overview">
        <Row id="agent-owner" title="Owner" note={ownerName} />
        {agent.status === "paused" ? (
          <Row id="agent-paused" title="Paused" note={agent.pausedReason ?? "No reason given"} />
        ) : null}
        <Row id="agent-folder" title="Home folder" note="Its own folder in Files" />
        <Row id="agent-computer" title="Computer" note={agent.hasComputer ? "Attached" : "None"} />
        <Row id="agent-template" title="Version" note={String(agent.templateVersion)} />
      </ObjectSection>
    );
  return (
    <>
      <ObjectPage
        key={`${agent.agentId}:${editing}`}
        id={agent.agentId}
        name={agent.name}
        kind="Agent"
        owner={ownerName}
        status={agent.status}
        parent="Agents"
        onBack={onBack}
        density="regular"
        actions={[
          { id: "edit", label: "Edit agent", destructive: false },
          { id: "pause", label: agent.status === "paused" ? "Resume agent" : "Pause agent", destructive: false },
          { id: "share", label: "Share", destructive: false },
          { id: "delete", label: "Delete agent", destructive: true },
        ]}
        impacts={{ delete: `Deleting ${agent.name} stops its work and moves its home to Trash.` }}
        tabs={withBaseTabs([{ id: "configuration", label: "Configuration", count: null }])}
        activeTabId={tab}
        onTab={setTab}
        onAction={run}
        sheetOpen={editing}
        sheetTitle="Quick edit agent"
        onCloseSheet={() => {
          setTried(false);
          setEditing(false);
        }}
        sheet={
          <View testID="agent-edit-sheet">
            <TextBox label="Name" value={name} onChange={setName} />
            <TextBox label="Role line" value={role} onChange={setRole} />
            <ModelSelect label="Model" value={model} onChange={setModel} />
            <ModelSelect label="Fallback model" none="None" value={fallback} onChange={setFallback} />
            <Select
              label="Account"
              value={accountPolicy}
              options={[
                { key: "asker", title: "The account of whoever asks" },
                { key: "key", title: "A shared key from the Vault" },
              ]}
              onChange={setAccountPolicy}
            />
            {accountPolicy === "key" ? (
              <TextBox label="Vault key handle" testID="agent-edit-key" value={accountKey} onChange={setAccountKey} />
            ) : null}
            <TextBox label="Tools allowed (comma separated)" value={allowed} onChange={setAllowed} />
            <TextBox label="Tools denied (comma separated)" value={denied} onChange={setDenied} />
            <Button
              label="Save agent"
              testID="agent-save"
              disabled={busy || !name.trim() || (accountPolicy === "key" && !accountKey.trim())}
              why={!name.trim() ? "Name the agent first" : undefined}
              onPress={() => {
                setTried(true);
                void onRun(
                  "agents.update",
                  {
                    agentId: agent.agentId,
                    patch: agentPatch(agent, {
                      name,
                      role,
                      model,
                      fallback,
                      accountPolicy,
                      accountKey,
                      allowed,
                      denied,
                    }),
                  },
                  "Agent updated",
                ).then((out) => {
                  if (out) setEditing(false);
                });
              }}
            />
            {tried && note ? <Note>{note}</Note> : null}
            {people.data ? (
              <>
                <Select
                  label="Hand over to"
                  value={newOwner}
                  options={[
                    { key: "", title: "Choose a person" },
                    ...people.data.principals
                      .filter((p) => p.id !== agent.ownerId)
                      .map((p) => ({ key: p.id, title: p.name })),
                  ]}
                  onChange={(value) => {
                    setNewOwner(value);
                    setHandover(false);
                  }}
                />
                {newOwner && !handover ? (
                  <Button label="Review handover" testID="agent-handover-review" onPress={() => setHandover(true)} />
                ) : null}
                {handover ? (
                  <>
                    <Note>{`${consoleData.name(newOwner)} becomes the owner of ${agent.name}, its home folder and what it owns. ${ownerName} keeps nothing on them.`}</Note>
                    <Button
                      label="Confirm handover"
                      testID="agent-handover-confirm"
                      danger
                      disabled={busy}
                      onPress={() =>
                        void onRun(
                          "agents.set_owner",
                          { agentId: agent.agentId, ownerId: newOwner },
                          "Agent handed over",
                        ).then((out) => {
                          if (out) {
                            setHandover(false);
                            setNewOwner("");
                            setEditing(false);
                          }
                        })
                      }
                    />
                  </>
                ) : null}
              </>
            ) : null}
          </View>
        }
      >
        {body}
        {note ? <Note>{note}</Note> : null}
        {shareNote ? <Note>{shareNote}</Note> : null}
      </ObjectPage>
      {share.element}
      {pausing ? (
        <Dialog
          title={`Pause ${agent.name}`}
          onClose={() => setPausing(false)}
          width={420}
          testID="agent-pause-dialog"
          actions={[
            { label: "Cancel", onPress: () => setPausing(false), testID: "agent-pause-cancel" },
            {
              label: "Pause agent",
              primary: true,
              testID: "agent-pause-confirm",
              onPress: () => {
                setPausing(false);
                void run("pause-confirm");
              },
            },
          ]}
        >
          <TextBox
            label="Reason (optional)"
            testID="agent-pause-reason"
            value={pauseReason}
            onChange={setPauseReason}
          />
        </Dialog>
      ) : null}
    </>
  );
}

type Actors = CapMap["access.actors.list"]["out"];
type Actor = Actors["actors"][number];
export const actorActivityQuery = (actorId: string) => ({ target: { kind: "actor", id: actorId }, limit: 50 }) as const;
type Connected = CapMap["mcp.connected.list"]["out"]["agents"][number];

/** Outside agents people connected through /mcp, and which of them act for their person including setup (owner ruling 3 Nov). An owner or admin takes a setup grant back here; only its person gives it. */
export function ConnectedApps(): ReactElement {
  const consoleData = useConsoleData();
  const list = useRead<CapMap["mcp.connected.list"]["out"]>("mcp.connected.list", { all: true });
  const action = useAction(list.refresh);
  const [removing, setRemoving] = useState<string | null>(null);
  if (!list.data) return <ReadState error={list.error} retry={list.refresh} />;
  const rows: readonly Connected[] = list.data.agents;
  const now = Date.now();
  return (
    <View testID="console-connected-apps">
      <Section title="Connected MCP apps" count={rows.length}>
        <Group>
          {rows.length === 0 ? (
            <Empty icon="doc">Nobody has connected an MCP app yet</Empty>
          ) : (
            rows.map((a) => (
              <Row
                key={a.agentId}
                id={`connected-${a.agentId}`}
                title={a.clientName}
                note={connectedNote(a, consoleData.name(a.person ?? ""), now)}
                trailing={
                  <Actions>
                    {a.setup === true ? (
                      <Button
                        label="Turn off setup"
                        testID={`connected-setup-off-${a.agentId}`}
                        disabled={action.busy}
                        onPress={() =>
                          void action.run(
                            "mcp.setup.set",
                            { agentId: a.agentId, setup: false },
                            "Setup turned off. It asks first now.",
                          )
                        }
                      />
                    ) : null}
                    {removing === a.agentId ? (
                      <Button
                        label="Confirm remove"
                        danger
                        testID={`connected-remove-confirm-${a.agentId}`}
                        disabled={action.busy}
                        onPress={() =>
                          void action
                            .run(
                              "mcp.connected.remove",
                              { agentId: a.agentId },
                              "Removed. Its sign-in ended and it went to Trash.",
                            )
                            .then(() => setRemoving(null))
                        }
                      />
                    ) : (
                      <Button
                        label="Remove"
                        testID={`connected-remove-${a.agentId}`}
                        disabled={action.busy}
                        onPress={() => setRemoving(a.agentId)}
                      />
                    )}
                  </Actions>
                }
              />
            ))
          )}
        </Group>
      </Section>
      {action.note ? <Note>{action.note}</Note> : null}
    </View>
  );
}

export function OutsideActors({ initialActorId = null }: { initialActorId?: string | null } = {}): ReactElement {
  const consoleData = useConsoleData();
  const list = useRead<Actors>("access.actors.list", {});
  const [name, setName] = useState("");
  const [provider, setProvider] = useState("other");
  const [token, setToken] = useState<{ value: string; expires: number } | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [newRole, setNewRole] = useState("");
  const rolesForNew = useRead<CapMap["access.roles.list"]["out"]>("access.roles.list", {});
  const [selectedId, setSelectedId] = useState<string | null>(initialActorId);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [filters, setFilters] = useState<ReadonlySet<string>>(new Set());
  const [bulkConfirm, setBulkConfirm] = useState(false);
  const action = useAction(list.refresh);
  if (!list.data) return <ReadState error={list.error} retry={list.refresh} />;
  const selected = list.data.actors.find((actor) => actor.id === selectedId) ?? null;
  if (selected)
    return (
      <ActorObject
        key={selected.id}
        actor={selected}
        busy={action.busy}
        note={action.note}
        onBack={() => setSelectedId(null)}
        onRun={action.run}
      />
    );
  const rows: ObjectListRow<Actor>[] = list.data.actors.map((actor) => ({
    id: actor.id,
    title: actor.name,
    note: `${providerTitle(actor.provider)} · ${cap1(actor.status)}${actor.engineerMcp ? " · Engineer MCP" : ""}`,
    search: `${consoleData.name(actor.owner)} ${actor.roles.join(" ")}`,
    filters: [actor.status, ...(actor.engineerMcp ? ["engineer"] : [])],
    value: actor,
    actions: [
      { label: "Open", onSelect: () => setSelectedId(actor.id) },
      { label: "Review access", onSelect: () => setSelectedId(actor.id) },
      { separator: true },
      {
        label: "Revoke",
        danger: true,
        onSelect: () => {
          setPicked(new Set([actor.id]));
          setBulkConfirm(true);
        },
      },
    ],
  }));
  const revokePicked = async (): Promise<void> => {
    for (const actorId of picked) {
      const out = await action.run("access.actors.revoke", { actorId }, "Outside agent revoked");
      if (out === undefined) return;
      setPicked((current) => {
        const next = new Set(current);
        next.delete(actorId);
        return next;
      }); // a retry after a failure starts from what is left
    }
    setPicked(new Set());
    setBulkConfirm(false);
  };
  return (
    <View testID="console-outside-actors">
      <ConnectedApps />
      <Section
        title="Outside agents"
        count={rows.length}
        right={<Button label="Connect a tool" testID="actor-new" onPress={() => setConnecting(true)} />}
      >
        <ObjectList
          rows={rows}
          selectedId={null}
          onOpen={(row) => setSelectedId(row.id)}
          filters={[
            { id: "active", label: "Active" },
            { id: "pending", label: "Pending" },
            { id: "revoked", label: "Revoked" },
            { id: "engineer", label: "Engineer MCP" },
          ]}
          activeFilters={filters}
          onFilters={setFilters}
          picked={picked}
          onPicked={setPicked}
          bulkActions={[{ label: "Revoke selected…", danger: true, onSelect: () => setBulkConfirm(true) }]}
          empty="No outside agents or API keys yet."
          testID="actors-object-list"
        />
      </Section>
      {bulkConfirm ? (
        <InlineConfirm
          question={"Revoke selected outside agents?"}
          note={
            <>
              {picked.size} outside {picked.size === 1 ? "agent" : "agents"} will lose access immediately. Open sessions
              and credentials stop working.
            </>
          }
          confirmLabel="Confirm revoke"
          disabled={action.busy || picked.size === 0}
          onConfirm={() => revokePicked()}
          onCancel={() => setBulkConfirm(false)}
        />
      ) : null}
      {connecting ? (
        <FormSheet
          title="Connect an outside tool"
          testID="actor-new-sheet"
          onClose={() => {
            setConnecting(false);
            setToken(null);
          }}
          submit={token ? "Done" : "Issue token"}
          disabled={!token && (!name.trim() || !provider.trim() || action.busy)}
          why={!name.trim() ? "Name it first" : !provider.trim() ? "Add the provider" : undefined}
          onSubmit={() => {
            if (token) {
              setConnecting(false);
              setToken(null);
              setName("");
              return;
            }
            void action
              .run<
                CapMap["access.actors.create"]["out"]
              >("access.actors.create", { name: name.trim(), provider: provider.trim(), ...(newRole ? { roleIds: [newRole] } : {}), idempotencyKey: attempt() }, "One-time token issued")
              .then((out) => {
                if (out) setToken({ value: out.oneTimeToken, expires: out.expiresAt });
              });
          }}
        >
          {token ? (
            <>
              <Note>Shown once. Expires {new Date(token.expires).toLocaleString()}.</Note>
              <Text selectable testID="actor-token">
                {token.value}
              </Text>
            </>
          ) : (
            <>
              <TextBox label="Name" value={name} onChange={setName} />
              <Select label="Provider" value={provider} options={PROVIDERS} onChange={setProvider} />
              {rolesForNew.data ? (
                <Select
                  label="Role"
                  value={newRole}
                  options={[
                    { key: "", title: "No role yet" },
                    ...rolesForNew.data.roles
                      .filter((r) => r.id !== "rol_owner" && r.id !== "owner" && r.assignableToAgents !== false)
                      .map((r) => ({ key: r.id, title: r.name })),
                  ]}
                  onChange={setNewRole}
                />
              ) : null}
            </>
          )}
        </FormSheet>
      ) : null}
      {action.note ? <Note>{action.note}</Note> : null}
    </View>
  );
}

function ActorObject({
  actor,
  busy,
  note,
  onBack,
  onRun,
}: {
  actor: Actor;
  busy: boolean;
  note: string;
  onBack: () => void;
  onRun: <T>(
    cap: string,
    input: unknown,
    success: string | ((out: T) => string | Promise<string>),
  ) => Promise<T | undefined>;
}): ReactElement {
  const consoleData = useConsoleData();
  const [tab, setTab] = useState("overview");
  const [editing, setEditing] = useState(false);
  const [provider, setProvider] = useState(actor.provider);
  const [roleIds, setRoleIds] = useState<ReadonlySet<string>>(new Set(actor.roles));
  const roles = useRead<CapMap["access.roles.list"]["out"]>("access.roles.list", {});
  const effective = useRead<CapMap["access.principals.effective"]["out"]>("access.principals.effective", {
    principal: { kind: "actor", id: actor.id },
  });
  const activity = useRead<CapMap["audit.list"]["out"]>("audit.list", actorActivityQuery(actor.id));
  const run = (id: string): void | Promise<boolean> => {
    if (id === "edit") {
      setEditing(true);
      return;
    }
    if (id === "engineer")
      return onRun(
        "access.actors.set_engineer_mcp",
        { actorId: actor.id, enabled: !actor.engineerMcp },
        "Engineer MCP access updated",
      ).then((out) => out !== undefined);
    if (id === "revoke")
      return onRun("access.actors.revoke", { actorId: actor.id }, "Outside agent revoked").then((out) => {
        if (out !== undefined) onBack();
        return out !== undefined;
      });
  };
  const body =
    tab === "access" ? (
      <ObjectSection title="Effective access" count={effective.data?.permissions.length ?? 0}>
        {effective.data ? (
          <>
            <Row id="actor-roles" title="Role" note={roleWords(effective.data.roles, roles.data?.roles) || "No role"} />
            {permissionLines(effective.data.permissions).flatMap((a) =>
              a.lines.map((line) => (
                <Row key={`${a.area}:${line}`} id={`actor-can-${a.area}-${line}`} title={line} note={a.title} />
              )),
            )}
            {effective.data.permissions.length === 0 ? (
              <Row id="actor-permissions" title="Nothing yet" note="Its role gives it no permissions" />
            ) : null}
            <Row id="actor-engineer" title="Engineer MCP" note={actor.engineerMcp ? "Allowed" : "Not allowed"} />
          </>
        ) : (
          <ReadState error={effective.error} retry={effective.refresh} />
        )}
      </ObjectSection>
    ) : tab === "activity" ? (
      <ObjectSection title="Activity" count={activity.data?.rows.length ?? 0}>
        {activity.data ? (
          activity.data.rows.length ? (
            activity.data.rows.map((row) => (
              <Row
                key={row.id}
                id={`actor-activity-${row.id}`}
                title={row.action}
                note={`${row.class} · ${new Date(row.at).toLocaleString()}`}
              />
            ))
          ) : (
            <Empty icon="doc">No changes to this outside agent</Empty>
          )
        ) : (
          <ReadState error={activity.error} retry={activity.refresh} />
        )}
      </ObjectSection>
    ) : (
      <ObjectSection title="Overview">
        <Row id="actor-provider" title="Provider" note={actor.provider} />
        <Row id="actor-owner" title="Owner" note={consoleData.name(actor.owner)} />
        <Row
          id="actor-last-seen"
          title="Last seen"
          note={actor.lastSeenAt ? new Date(actor.lastSeenAt).toLocaleString() : "Never"}
        />
      </ObjectSection>
    );
  const added = [...roleIds].filter((id) => !actor.roles.includes(id));
  const removed = actor.roles.filter((id) => !roleIds.has(id));
  const roleName = (id: string): string => roles.data?.roles.find((role) => role.id === id)?.name ?? id;
  return (
    <ObjectPage
      key={`${actor.id}:${editing}`}
      id={actor.id}
      name={actor.name}
      kind="Outside agent"
      owner={consoleData.name(actor.owner)}
      status={actor.status}
      parent="Outside agents"
      onBack={onBack}
      density="regular"
      actions={[
        { id: "edit", label: "Edit outside agent", destructive: false },
        { id: "engineer", label: actor.engineerMcp ? "Remove Engineer MCP" : "Allow Engineer MCP", destructive: true },
        { id: "revoke", label: "Revoke", destructive: true },
      ]}
      impacts={{
        engineer: actor.engineerMcp
          ? `Removing Engineer MCP blocks ${actor.name} from terminal, computer and engineering tools.`
          : `Allowing Engineer MCP gives ${actor.name} terminal, computer and engineering tools.`,
        revoke: `Revoking ${actor.name} stops its credentials and open sessions immediately.`,
      }}
      tabs={withBaseTabs([])}
      activeTabId={tab}
      onTab={setTab}
      onAction={run}
      sheetOpen={editing}
      sheetTitle="Quick edit outside agent"
      onCloseSheet={() => setEditing(false)}
      sheet={
        <View>
          <Select
            label="Provider"
            value={PROVIDERS.some((p) => p.key === provider) ? provider : "other"}
            options={PROVIDERS}
            onChange={setProvider}
          />
          {roles.data ? (
            <>
              <Note>Roles</Note>
              {roles.data.roles
                .filter((role) => role.id !== "rol_owner" && role.id !== "owner")
                .map((role) => (
                  <Row
                    key={role.id}
                    id={`actor-role-choice-${role.id}`}
                    title={role.name}
                    note={roleIds.has(role.id) ? "Selected" : "Not selected"}
                    onPress={() =>
                      setRoleIds((current) => {
                        const next = new Set(current);
                        if (next.has(role.id)) next.delete(role.id);
                        else next.add(role.id);
                        return next;
                      })
                    }
                    trailing={
                      <Button
                        label={roleIds.has(role.id) ? "Deselect" : "Select"}
                        onPress={() =>
                          setRoleIds((current) => {
                            const next = new Set(current);
                            if (next.has(role.id)) next.delete(role.id);
                            else next.add(role.id);
                            return next;
                          })
                        }
                      />
                    }
                  />
                ))}
              {added.length || removed.length ? (
                <Note>
                  {added.length ? `Add ${added.map(roleName).join(", ")}. ` : ""}
                  {removed.length ? `Remove ${removed.map(roleName).join(", ")}.` : ""}
                </Note>
              ) : (
                <Empty icon="doc">No role changes</Empty>
              )}
            </>
          ) : (
            <ReadState error={roles.error} retry={roles.refresh} />
          )}
          <Button
            label="Save outside agent"
            disabled={busy || !provider.trim() || !roles.data}
            onPress={() =>
              void onRun(
                "access.actors.update",
                { actorId: actor.id, provider: provider.trim(), roleIds: [...roleIds] },
                "Outside agent updated",
              ).then((out) => {
                if (out) setEditing(false);
              })
            }
          />
        </View>
      }
    >
      {body}
      {note ? <Note>{note}</Note> : null}
    </ObjectPage>
  );
}

type Computers = CapMap["computers.list"]["out"];
/** One plain line on an old desktop's move to the agent's workspace and Space browser, or nothing while it has not ended. */
export function movedLine(m: { state: "done" | "partial" | "failed"; at: number; error?: string } | undefined): string {
  if (!m) return "";
  const day = new Date(m.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  if (m.state === "done")
    return `Moved to a workspace and the Space browser on ${day}. Remove this desktop when you no longer need it`;
  if (m.state === "partial")
    return `Moved to a workspace and the Space browser on ${day}, but its sign-ins did not come along: the agent signs in again once. Remove this desktop when you no longer need it`;
  if (m.error?.startsWith("Moving its sign-ins was interrupted")) return m.error.replace(/\.$/, "");
  return `The move to a workspace and the Space browser did not work${m.error ? `: ${m.error.replace(/\.+$/, "")}` : ""}`;
}
type Computer = Computers["computers"][number];
export function AgentComputers({ initialComputerId = null }: { initialComputerId?: string | null } = {}): ReactElement {
  const list = useRead<Computers>("computers.list", {});
  const health = useRead<CapMap["computers.health"]["out"]>("computers.health", {});
  const agents = useRead<Agents>("agents.list", {});
  const [selectedId, setSelectedId] = useState<string | null>(initialComputerId);
  const [filters, setFilters] = useState<ReadonlySet<string>>(new Set());
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [bulkConfirm, setBulkConfirm] = useState(false);
  const action = useAction(() => {
    list.refresh();
    agents.refresh();
  });
  if (!list.data || !agents.data)
    return (
      <ReadState
        error={list.error ?? agents.error}
        retry={() => {
          list.refresh();
          agents.refresh();
        }}
      />
    );
  const selected = list.data.computers.find((computer) => computer.computerId === selectedId) ?? null;
  if (selected)
    return (
      <ComputerObject
        key={selected.computerId}
        computer={selected}
        busy={action.busy}
        note={action.note}
        onBack={() => setSelectedId(null)}
        onRun={action.run}
      />
    );
  const rows: ObjectListRow<Computer>[] = list.data.computers.map((computer) => ({
    id: computer.computerId,
    title: computer.caption ?? computer.computerId,
    note: [
      `${computer.state} · ${computer.tabs}/${computer.tabLimit} tabs · ${computer.host}`,
      movedLine(computer.moved),
    ]
      .filter(Boolean)
      .join(". "),
    search: `${computer.agentId}`,
    filters: [computer.state, computer.host, ...(computer.recording ? ["recording"] : [])],
    value: computer,
    actions: [
      { label: "Open", onSelect: () => setSelectedId(computer.computerId) },
      {
        label: computer.state === "asleep" ? "Wake" : "Sleep",
        onSelect: () =>
          void action.run(
            computer.state === "asleep" ? "computers.wake" : "computers.sleep",
            { computerId: computer.computerId },
            computer.state === "asleep" ? "Computer waking" : "Computer sleeping",
          ),
      },
      { separator: true },
      {
        label: "Remove",
        danger: true,
        onSelect: () => {
          setPicked(new Set([computer.computerId]));
          setBulkConfirm(true);
        },
      },
    ],
  }));
  const removePicked = async (): Promise<void> => {
    for (const computerId of picked) {
      const out = await action.run("computers.remove", { computerId }, "Computer removed");
      if (out === undefined) return;
      setPicked((current) => {
        const next = new Set(current);
        next.delete(computerId);
        return next;
      }); // a retry after a failure starts from what is left
    }
    setPicked(new Set());
    setBulkConfirm(false);
  };
  return (
    <View testID="console-agent-computers">
      {health.data ? (
        <Section title="Computer host">
          <Group>
            <Row
              title={
                health.data.runtime === "missing" && health.data.state === "healthy"
                  ? "No container runtime"
                  : health.data.state === "down"
                    ? "Host unavailable"
                    : health.data.state === "degraded"
                      ? "Host needs attention"
                      : "Host ready"
              }
              note={health.data.detail ?? `${health.data.awake} awake · ${health.data.asleep} asleep`}
            />
          </Group>
          <Button label="Recheck computer host" onPress={health.refresh} />
        </Section>
      ) : health.error ? (
        <ReadState error={health.error} retry={health.refresh} />
      ) : null}
      <Section title="Agent computers" count={rows.length}>
        <ObjectList
          rows={rows}
          selectedId={null}
          onOpen={(row) => setSelectedId(row.id)}
          filters={[
            { id: "working", label: "Working" },
            { id: "asleep", label: "Asleep" },
            { id: "error", label: "Error" },
            { id: "server", label: "Server" },
            { id: "vm", label: "VM" },
            { id: "recording", label: "Recording" },
          ]}
          activeFilters={filters}
          onFilters={setFilters}
          picked={picked}
          onPicked={setPicked}
          bulkActions={[{ label: "Remove selected…", danger: true, onSelect: () => setBulkConfirm(true) }]}
          empty="No agent computers."
          testID="computers-object-list"
        />
      </Section>
      {bulkConfirm ? (
        <InlineConfirm
          question={"Remove selected computers?"}
          note={
            <>
              {picked.size} browser profile{picked.size === 1 ? "" : "s"} and local computer state will be removed.
            </>
          }
          confirmLabel="Confirm removal"
          disabled={action.busy || picked.size === 0}
          onConfirm={() => removePicked()}
          onCancel={() => setBulkConfirm(false)}
        />
      ) : null}
      {action.note ? <Note>{action.note}</Note> : null}
    </View>
  );
}

function ComputerObject({
  computer,
  busy,
  note,
  onBack,
  onRun,
}: {
  computer: Computer;
  busy: boolean;
  note: string;
  onBack: () => void;
  onRun: <T>(
    cap: string,
    input: unknown,
    success: string | ((out: T) => string | Promise<string>),
  ) => Promise<T | undefined>;
}): ReactElement {
  const consoleData = useConsoleData();
  const [tab, setTab] = useState("overview");
  const [editing, setEditing] = useState(false);
  const [tabLimit, setTabLimit] = useState(String(computer.tabLimit));
  const activity = useRead<CapMap["audit.list"]["out"]>("audit.list", {
    resource: { type: "computer", id: computer.computerId },
    limit: 50,
  });
  const run = (id: string): void | Promise<boolean> => {
    if (id === "edit") {
      setEditing(true);
      return;
    }
    if (id === "power")
      return onRun(
        computer.state === "asleep" ? "computers.wake" : "computers.sleep",
        { computerId: computer.computerId },
        computer.state === "asleep" ? "Computer waking" : "Computer sleeping",
      ).then((out) => out !== undefined);
    if (id === "remove")
      return onRun("computers.remove", { computerId: computer.computerId }, "Computer removed").then((out) => {
        if (out !== undefined) onBack();
        return out !== undefined;
      });
  };
  const agentName = consoleData.name(computer.agentId);
  const body =
    tab === "access" ? (
      <ObjectSection title="Access">
        <Row id="computer-access-agent" title="Agent" note={agentName} />
        <Row
          id="computer-access-note"
          title="Control"
          note="Access follows the assigned agent and its current owner."
        />
      </ObjectSection>
    ) : tab === "activity" ? (
      <ObjectSection title="Activity" count={activity.data?.rows.length ?? 0}>
        {activity.data ? (
          activity.data.rows.length ? (
            activity.data.rows.map((row) => (
              <Row
                key={row.id}
                id={`computer-activity-${row.id}`}
                title={row.action}
                note={`${row.class} · ${new Date(row.at).toLocaleString()}`}
              />
            ))
          ) : (
            <Empty icon="doc">No recorded activity for this computer</Empty>
          )
        ) : (
          <ReadState error={activity.error} retry={activity.refresh} />
        )}
      </ObjectSection>
    ) : tab === "configuration" ? (
      <ObjectSection title="Configuration">
        <Row id="computer-tabs" title="Tabs" note={`${computer.tabs} open · limit ${computer.tabLimit}`} />
        <Row id="computer-host" title="Host" note={computer.host} />
        <Row id="computer-recording" title="Recording" note={computer.recording ? "On" : "Off"} />
      </ObjectSection>
    ) : (
      <ObjectSection title="Overview">
        <Row id="computer-agent" title="Agent" note={agentName} />
        <Row
          id="computer-disk"
          title="Profile disk"
          note={computer.diskBytes === undefined ? "No size reported" : `${computer.diskBytes} bytes`}
        />
        <Row
          id="computer-active"
          title="Last active"
          note={computer.lastActiveAt ? new Date(computer.lastActiveAt).toLocaleString() : "Never"}
        />
      </ObjectSection>
    );
  return (
    <ObjectPage
      key={`${computer.computerId}:${editing}`}
      id={computer.computerId}
      name={computer.caption ?? computer.computerId}
      kind="Agent computer"
      owner={agentName}
      status={computer.state}
      parent="Agent computers"
      onBack={onBack}
      density="regular"
      actions={[
        { id: "edit", label: "Edit configuration", destructive: false },
        { id: "power", label: computer.state === "asleep" ? "Wake computer" : "Sleep computer", destructive: false },
        { id: "remove", label: "Remove computer", destructive: true },
      ]}
      impacts={{
        remove: `Removing ${computer.caption ?? computer.computerId} deletes its browser profile and local computer state.`,
      }}
      tabs={withBaseTabs([{ id: "configuration", label: "Configuration", count: null }])}
      activeTabId={tab}
      onTab={setTab}
      onAction={run}
      sheetOpen={editing}
      sheetTitle="Quick edit computer"
      onCloseSheet={() => setEditing(false)}
      sheet={
        <View>
          <Stepper
            label="Tab limit"
            help="How many browser tabs the agent may keep open"
            value={Number(tabLimit) || 1}
            onChange={(n) => setTabLimit(String(n))}
            max={50}
          />
          <Button
            label="Save computer"
            disabled={busy || !Number.isInteger(Number(tabLimit)) || Number(tabLimit) < 1}
            onPress={() =>
              void onRun(
                "computers.configure",
                { computerId: computer.computerId, tabLimit: Number(tabLimit) },
                "Computer configuration saved",
              ).then((out) => {
                if (out) setEditing(false);
              })
            }
          />
        </View>
      }
    >
      {body}
      {note ? <Note>{note}</Note> : null}
    </ObjectPage>
  );
}

export function AgentTemplate(): ReactElement {
  const agents = useRead<CapMap["agents.list"]["out"]>("agents.list", {});
  const [scope, setScope] = useState<"all" | "one">("one"),
    [agentId, setAgentId] = useState("");
  const target = { scope, ...(scope === "one" ? { agentId } : {}) };
  const template = useRead<CapMap["agents.template.get"]["out"]>("agents.template.get", {});
  const suggestions = useRead<CapMap["agents.suggestions.list"]["out"]>("agents.suggestions.list", {
    kind: "template",
    state: ["open"],
  });
  const [preview, setPreview] = useState<CapMap["agents.template.preview"]["out"] | null>(null);
  const action = useAction(() => {
    template.refresh();
    suggestions.refresh();
  });
  if (!template.data || !suggestions.data)
    return (
      <ReadState
        error={template.error ?? suggestions.error}
        retry={() => {
          template.refresh();
          suggestions.refresh();
        }}
      />
    );
  const files = template.data.files.map((file) => (
    <Row key={file} id={`template-file-${file}`} title={file} note="Where it applies" />
  ));
  const proposed = suggestions.data.suggestions.map((item) => (
    <Row
      key={item.suggestionId}
      id={`template-suggestion-${item.suggestionId}`}
      title={item.file}
      note={`${item.widening ? "Widens access · " : ""}${item.reason ?? "Suggested change"}`}
      trailing={
        <Actions>
          <Button
            label="Allow"
            onPress={() =>
              void action.run("agents.suggestion.accept", { suggestionId: item.suggestionId }, "Suggestion accepted")
            }
          />
          <Button
            label="Dismiss"
            onPress={() =>
              void action.run("agents.suggestion.dismiss", { suggestionId: item.suggestionId }, "Suggestion dismissed")
            }
          />
        </Actions>
      }
    />
  ));
  return (
    <View testID="console-agent-template">
      <Section title="Defaults for new agents" count={`Version ${template.data.version}`}>
        <Group>
          <Row id="template-mode" title="Mode" note={template.data.mode} />
          <Row id="template-agents" title="Agents" note={String(template.data.agents)} />
          {files}
        </Group>
      </Section>
      <Select
        label="Behavior"
        value={template.data.mode}
        options={[
          { key: "suggest", title: "Suggest updates to existing agents" },
          { key: "new_only", title: "New agents only" },
          { key: "off", title: "Off" },
        ]}
        onChange={(value) => {
          if (!action.busy)
            void action.run("settings.set", { key: "agents.template_mode", value }, "Behavior saved").then((out) => {
              if (out) setPreview(null);
            });
        }}
      />
      <TemplateFiles
        onChanged={() => {
          template.refresh();
          suggestions.refresh();
          setPreview(null);
        }}
      />
      <Select
        label="Applies to"
        value={scope}
        options={[
          { key: "one", title: "Try one agent" },
          { key: "all", title: "All existing agents" },
        ]}
        onChange={(value) => {
          setScope(value as "all" | "one");
          setPreview(null);
        }}
      />
      {scope === "one" ? (
        <Select
          label="Target agent"
          value={agentId}
          loading={!agents.data && !agents.error}
          options={[
            { key: "", title: "Choose an agent" },
            ...(agents.data?.agents ?? []).map((agent) => ({ key: agent.agentId, title: agent.name })),
          ]}
          onChange={(value) => {
            setAgentId(value);
            setPreview(null);
          }}
        />
      ) : null}
      <Actions>
        <Button
          label="Preview selected target"
          testID="template-preview"
          disabled={action.busy || (scope === "one" && !agentId)}
          onPress={() =>
            void action
              .run<CapMap["agents.template.preview"]["out"]>("agents.template.preview", target, () => "Preview ready")
              .then((out) => {
                if (out) setPreview(out);
              })
          }
        />
        {preview ? (
          <Button
            label="Update agents"
            disabled={action.busy}
            onPress={() =>
              void action.run("agents.template.apply", target, "Defaults applied").then((out) => {
                if (out) setPreview(null);
              })
            }
          />
        ) : null}
      </Actions>
      {preview ? (
        <Note>
          {preview.agents} agents; {preview.filesAdded} files added; {preview.suggestions} suggestions;{" "}
          {preview.widening} widen access.
        </Note>
      ) : null}
      <Section title="Open suggestions" count={proposed.length}>
        <Group>{proposed.length ? proposed : <Empty icon="doc">No open suggestions</Empty>}</Group>
      </Section>
      {action.note ? <Note>{action.note}</Note> : null}
    </View>
  );
}
