import { PersonReset } from "./PersonReset.tsx";
import { useState } from "react";
import type { ReactElement } from "react";
import { View } from "react-native";
import type {
  AccessPrincipalsGetOut,
  MembersRemoveIn,
  MembersRemovePreviewOut,
  SpacesGetOut,
} from "../../../../../generated/types.ts";
import { Row } from "../../../../../ui/src/Row/index.tsx";
import { SubjectPicker } from "../objects/pickers.tsx";
import { useIdentityName, useObjectNames, typeName } from "../objects/names.ts";
import { Group, Section } from "../shell/ui.tsx";
import { useConsoleData } from "../shell/data.tsx";
import { Help, Actions, Button, TextBox, Note, ReadState, Select, useAction, useRead } from "./shared.tsx";
import { InlineConfirm } from "../../../../../ui/src/InlineConfirm/index.tsx";
type Preview = MembersRemovePreviewOut;
type Step = MembersRemoveIn["plan"][number];
export function defaultRemovalPlan(preview: Preview): Step[] {
  return preview.items.map((item) => ({
    kind: item.kind,
    action: item.defaultAction,
    ...(item.defaultAction === "reassign" && item.reassignTo ? { to: item.reassignTo } : {}),
  }));
}
/** Agents only the person or a few people know: how many stop, never which. */
export function privateAgentsLine(preview: Preview): string {
  const n = preview.pausesPrivateAgents ?? 0;
  return n === 0 ? "" : `Pauses ${n} private ${n === 1 ? "agent" : "agents"}`;
}
export function removalImpact(name: string, preview: Preview): string {
  return `Remove ${name}? Their roles, group memberships and device sessions end. ${preview.items.reduce((count, item) => count + item.count, 0)} owned items follow the reviewed plan. Devices purge their local copies on next contact. This cannot be undone by reactivating the account.`;
}
export function PersonLifecycle({ personId, refresh }: { personId: string; refresh: () => void }): ReactElement {
  const data = useConsoleData();
  const query = useRead<AccessPrincipalsGetOut>("access.principals.get", {
    principal: { kind: "person", id: personId },
  });
  const space = useRead<SpacesGetOut>("spaces.get", {});
  const [reset, setReset] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [confirmSuspend, setConfirmSuspend] = useState(false);
  const [reason, setReason] = useState("");
  const action = useAction(() => {
    query.refresh();
    refresh();
  });
  if (!query.data || !space.data)
    return (
      <ReadState
        error={query.error ?? space.error}
        retry={() => {
          query.refresh();
          space.refresh();
        }}
      />
    );
  const person = query.data.principal;
  if (person.name === person.id) return <Note>This person's name is unavailable. Refresh the directory first.</Note>;
  const protectedPerson = person.id === data.me.id || space.data.space.owner === person.id;
  return (
    <View testID="person-lifecycle">
      <Section title="Account lifecycle">
        <Group>
          <Row title="Status" note={person.status} />
        </Group>
        {protectedPerson ? (
          <Note>
            {person.id === data.me.id
              ? "Use your own account settings to leave or manage sign-in."
              : "Transfer Space ownership before suspending or removing this person."}
          </Note>
        ) : person.status === "removed" ? (
          <Help>
            This person was removed. Invite them again to rejoin; reactivation does not restore a removed account.
          </Help>
        ) : (
          <>
            <TextBox label="Reason (optional)" value={reason} onChange={setReason} />
            <Actions>
              {person.status === "suspended" ? (
                <Button
                  label="Reactivate person"
                  testID="person-reactivate"
                  disabled={action.busy}
                  onPress={() => void action.run("members.reactivate", { personId }, "Person reactivated")}
                />
              ) : (
                <Button label="Suspend…" danger disabled={action.busy} onPress={() => setConfirmSuspend(true)} />
              )}
              <Button
                label="Review removal plan"
                testID="person-remove-review"
                danger
                disabled={action.busy}
                onPress={() => setRemoving(true)}
              />
            </Actions>
            {data.can("access.manage") && person.status === "active" ? (
              <Button label="Review sign-in reset" testID="person-reset-open" danger onPress={() => setReset(true)} />
            ) : null}
            {confirmSuspend ? (
              <>
                <InlineConfirm
                  question={`Suspend ${person.name}?`}
                  note="Their access ends and devices purge their local copies on next contact. Reactivation can restore access later."
                  cancelLabel="Cancel suspension"
                  confirmLabel="Confirm suspension"
                  confirmTestID="person-suspend-confirm"
                  disabled={action.busy}
                  onConfirm={() =>
                    action
                      .run(
                        "members.suspend",
                        { personId, ...(reason.trim() ? { reason: reason.trim() } : {}) },
                        "Person suspended",
                      )
                      .then((result) => {
                        if (result) setConfirmSuspend(false);
                      })
                  }
                  onCancel={() => setConfirmSuspend(false)}
                />
              </>
            ) : null}
          </>
        )}
        {action.note ? <Note>{action.note}</Note> : null}
      </Section>
      {reset && !protectedPerson && person.status === "active" ? (
        <PersonReset personId={personId} name={person.name} onClose={() => setReset(false)} />
      ) : null}
      {removing ? (
        <RemovalPlan
          personId={personId}
          name={person.name}
          reason={reason}
          onClose={() => setRemoving(false)}
          onDone={() => {
            setRemoving(false);
            query.refresh();
            refresh();
          }}
        />
      ) : null}
    </View>
  );
}
function RemovalPlan({
  personId,
  name,
  reason,
  onClose,
  onDone,
}: {
  personId: string;
  name: string;
  reason: string;
  onClose: () => void;
  onDone: () => void;
}): ReactElement {
  const preview = useRead<Preview>("members.remove_preview", { personId });
  const [editing, setEditing] = useState<string | null>(null);
  const [changes, setChanges] = useState<Step[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const action = useAction(() => undefined);
  if (!preview.data) return <ReadState error={preview.error} retry={preview.refresh} />;
  const plan = defaultRemovalPlan(preview.data).map(
    (step) => changes.find((value) => value.kind === step.kind) ?? step,
  );
  const change = (step: Step) => {
    setChanges((previous) => [...previous.filter((value) => value.kind !== step.kind), step]);
    setConfirmed(false);
  };
  const invalid = plan.some(
    (step) =>
      step.action === "reassign" &&
      preview.data!.items.find((item) => item.kind === step.kind)!.count > 0 &&
      (!step.to || step.to === personId),
  );
  return (
    <Section title="Removal plan">
      <Help>
        The server prepared this plan from the person’s currently owned resources. It checks ownership, legal holds and
        transfer targets again before applying it.
      </Help>
      <Group>
        {preview.data.items
          .filter((item) => item.count > 0)
          .map((item) => (
            <Row
              key={item.kind}
              title={typeName(item.kind)}
              note={`${item.count} owned items · ${typeName(plan.find((step) => step.kind === item.kind)!.action)}`}
              onPress={() => setEditing(item.kind)}
              trailing={
                <Button
                  label={`Edit ${typeName(item.kind).toLowerCase()} plan`}
                  onPress={() => setEditing(item.kind)}
                />
              }
            />
          ))}
        {privateAgentsLine(preview.data) ? (
          <Row id="removal-private-agents" title="Private agents" note={privateAgentsLine(preview.data)} />
        ) : null}
        {preview.data.items.every((item) => item.count === 0) ? (
          <Row
            title="No owned items need transfer"
            note="Roles, groups, pending invites and device sessions still end."
          />
        ) : null}
      </Group>
      {editing && preview.data.items.find((item) => item.kind === editing) ? (
        <RemovalStep
          item={preview.data.items.find((item) => item.kind === editing)!}
          step={plan.find((step) => step.kind === editing)!}
          onChange={change}
        />
      ) : null}
      <Note>
        Legal holds can prevent deletion.
      </Note>
      {confirmed ? (
        <>
          <InlineConfirm
            question={removalImpact(name, preview.data)}
            cancelLabel="Back to plan"
            confirmLabel="Confirm removal"
            confirmTestID="person-remove-confirm"
            disabled={action.busy || invalid}
            onConfirm={() =>
              action
                .run(
                  "members.remove",
                  { personId, plan, ...(reason.trim() ? { reason: reason.trim() } : {}) },
                  "Person removed",
                )
                .then((result) => {
                  if (result) onDone();
                })
            }
            onCancel={() => setConfirmed(false)}
          />
        </>
      ) : (
        <Button
          label="Review removal impact"
          testID="person-remove-impact"
          disabled={invalid || action.busy}
          onPress={() => setConfirmed(true)}
        />
      )}
      <Button label="Cancel removal" onPress={onClose} />
      {action.note ? <Note>{action.note}</Note> : null}
    </Section>
  );
}
function RemovalStep({
  item,
  step,
  onChange,
}: {
  item: Preview["items"][number];
  step: Step;
  onChange: (step: Step) => void;
}): ReactElement {
  const [choosing, setChoosing] = useState(false);
  const names = useObjectNames({
    identities: [],
    resources: item.sample.map((sample) => ({ type: sample.type, id: sample.id })),
  });
  const target = useIdentityName({ kind: "person", id: step.to ?? "" });
  return (
    <View>
      <Row title={typeName(item.kind)} note={`${item.count} owned items`} />
      <Select
        label={`Action for ${typeName(item.kind).toLowerCase()}`}
        value={step.action}
        options={item.options.map((key) => ({ key, title: typeName(key) }))}
        onChange={(value) => onChange({ ...step, action: value as Step["action"] })}
      />
      {step.action === "reassign" ? (
        <>
          <Row
            title="Transfer to"
            note={step.to ? target : "Choose an active person"}
            trailing={<Button label="Choose recipient" onPress={() => setChoosing(!choosing)} />}
          />
          {choosing ? (
            <SubjectPicker
              kinds={["person"]}
              {...(step.to ? { value: { kind: "person", id: step.to } } : {})}
              label="Recipient"
              testID={`removal-recipient-${item.kind}`}
              onChange={(value) => {
                onChange({ ...step, to: value.id });
                setChoosing(false);
              }}
            />
          ) : null}
        </>
      ) : null}
      <Group>
        {item.sample.map((sample) => (
          <Row
            key={`${sample.type}:${sample.id}`}
            title={sample.title === sample.id ? names.resource({ type: sample.type, id: sample.id }) : sample.title}
            note={typeName(sample.type)}
          />
        ))}
      </Group>
    </View>
  );
}
