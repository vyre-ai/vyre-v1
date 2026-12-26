import { useState } from "react";
import { worthShowing } from "../../places/records/sidebar/model.ts";
import type { ReactElement } from "react";
import { View } from "react-native";
import { Dialog } from "../../../../../ui/src/Dialog/index.tsx";
import type { CapMap } from "../../../../../generated/types.ts";
import { Row } from "../../../../../ui/src/Row/index.tsx";
import { Empty, Group, Section } from "../shell/ui.tsx";
import { useConsoleData } from "../shell/data.tsx";
import {
  Actions,
  Button,
  TextBox,
  Note,
  ReadState,
  Segmented,
  Select,
  attempt,
  useAction,
  useRead,
} from "./shared.tsx";

type Schema = CapMap["schema.describe"]["out"];
type SchemaOp = CapMap["schema.diff"]["in"]["ops"][number];
type SchemaMode = "type.create" | "field.add" | "field.update" | "field.rename" | "field.drop" | "type.drop";

export function exactSchemaApplyInput(preview: CapMap["schema.diff"]["out"], ops: readonly SchemaOp[]) {
  return {
    ops: [...ops],
    previewToken: preview.previewToken,
    confirm: preview.items.filter((item) => item.destructive).map((item) => item.itemKey),
    reason: "Console record type builder",
    idempotencyKey: attempt(),
  };
}

export function SchemaPage(): ReactElement {
  const types = useRead<Schema>("schema.describe", {});
  // a new Space shows Contacts only: the types modules need stay out of the list while they are empty (owner ruling 31 Oct 2026, the same rule as the Records sidebar)
  const used = useRead<CapMap["schema.types.list"]["out"]>("schema.types.list", { section: "space" });
  const changes = useRead<CapMap["schema.changes.list"]["out"]>("schema.changes.list", {});
  const trash = useRead<CapMap["schema.trash.list"]["out"]>("schema.trash.list", {});
  const fieldTypes = useRead<CapMap["schema.field_types"]["out"]>("schema.field_types", {});
  const [selected, setSelected] = useState<Schema["types"][number] | null>(null);
  const [mode, setMode] = useState<SchemaMode>("field.add");
  const [builder, setBuilder] = useState(false);
  const [typeKey, setTypeKey] = useState("");
  const [typeTitle, setTypeTitle] = useState("");
  const [typePlural, setTypePlural] = useState("");
  const [fieldKey, setFieldKey] = useState("");
  const [fieldTitle, setFieldTitle] = useState("");
  const [fieldType, setFieldType] = useState("text");
  const [newKey, setNewKey] = useState("");
  const [required, setRequired] = useState(false);
  const [preview, setPreview] = useState<CapMap["schema.diff"]["out"] | null>(null);
  const [previewOps, setPreviewOps] = useState<SchemaOp[] | null>(null);
  const action = useAction(() => {
    types.refresh();
    changes.refresh();
    trash.refresh();
    fieldTypes.refresh();
  });
  if (!types.data || !changes.data || !trash.data || !fieldTypes.data)
    return (
      <ReadState
        error={types.error ?? changes.error ?? trash.error ?? fieldTypes.error}
        retry={() => {
          types.refresh();
          changes.refresh();
          trash.refresh();
          fieldTypes.refresh();
        }}
      />
    );
  const rows = types.data.types
    .filter((type) => {
      const u = used.data?.types.find((x) => x.key === type.key);
      return (
        u === undefined ||
        worthShowing({ key: type.key, rowCount: u.rowCount, ...(u.syncedFrom ? { syncedFrom: u.syncedFrom } : {}) })
      );
    })
    .map((type) => (
      <Row
        key={type.key}
        id={`console-schema-${type.key}`}
        title={type.title}
        note={`${type.fields.length} fields · ${type.label} · Version ${type.version}${type.syncedFrom ? ` · Synced from ${type.syncedFrom}` : ""}`}
        onPress={() => setSelected(type)}
      />
    ));
  const knownFieldType = fieldTypes.data.fieldTypes.some((item) => item.key === fieldType);
  const op = ((): SchemaOp | null => {
    if (mode === "type.create")
      return typeKey.trim() && typeTitle.trim()
        ? {
            op: mode,
            type: typeKey.trim(),
            def: {
              title: typeTitle.trim(),
              plural: typePlural.trim() || `${typeTitle.trim()}s`,
              icon: "table",
              label: "internal",
              titleField: "name",
              fields: [{ key: "name", type: "text", title: "Name", required: true }],
            },
          }
        : null;
    if (!selected) return null;
    if (mode === "type.drop") return { op: mode, type: selected.key };
    if (!fieldKey.trim()) return null;
    if (mode === "field.drop") return { op: mode, type: selected.key, field: fieldKey.trim() };
    if (mode === "field.rename")
      return newKey.trim() ? { op: mode, type: selected.key, field: fieldKey.trim(), newKey: newKey.trim() } : null;
    if (!fieldTitle.trim() || !knownFieldType) return null;
    return {
      op: mode,
      type: selected.key,
      field: fieldKey.trim(),
      def: { title: fieldTitle.trim(), type: fieldType, required },
    };
  })();
  const chooseMode = (next: SchemaMode): void => {
    setMode(next);
    setPreview(null);
    setPreviewOps(null);
  };
  return (
    <View testID="console-schema">
      <Section
        title="Record types"
        count={rows.length}
        right={
          <Button
            label="New record type"
            testID="schema-new-type"
            onPress={() => {
              chooseMode("type.create");
              setBuilder(true);
            }}
          />
        }
      >
        <Group>{rows.length ? rows : <Empty icon="data">No record types yet</Empty>}</Group>
      </Section>
      {selected ? (
        <Section
          title={selected.title}
          right={
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Button
                label="Add field"
                testID="schema-add-field"
                onPress={() => {
                  chooseMode("field.add");
                  setFieldKey("");
                  setFieldTitle("");
                  setBuilder(true);
                }}
              />
              <Button
                label="Drop type"
                danger
                onPress={() => {
                  chooseMode("type.drop");
                  setBuilder(true);
                }}
              />
            </View>
          }
        >
          <Group>
            <Row id="schema-key" title="Key" note={selected.key} />
            <Row id="schema-label" title="Label" note={selected.label} />
            {selected.fields.map((field) => (
              <Row
                key={field.key}
                id={`schema-field-${field.key}`}
                title={field.title}
                note={`${field.type}${field.required ? " · Required" : ""}${field.label ? ` · ${field.label}` : ""}`}
                onPress={() => {
                  setFieldKey(field.key);
                  setFieldTitle(field.title);
                  setFieldType(field.type);
                  setRequired(Boolean(field.required));
                  chooseMode("field.update");
                  setBuilder(true);
                }}
              />
            ))}
          </Group>
        </Section>
      ) : null}
      {builder ? (
        <Dialog
          title={
            mode === "type.create" ? "New record type" : mode === "type.drop" ? "Drop record type" : "Change a field"
          }
          width={520}
          onClose={() => setBuilder(false)}
          actions={[{ label: "Close", onPress: () => setBuilder(false), testID: "sheet-cancel" }]}
        >
          <Group>
            {mode !== "type.create" && mode !== "type.drop" ? (
              <Segmented
                value={mode}
                onChange={(v) => chooseMode(v as SchemaMode)}
                options={[
                  { key: "field.add", title: "Add" },
                  { key: "field.update", title: "Edit" },
                  { key: "field.rename", title: "Rename" },
                  { key: "field.drop", title: "Drop" },
                ]}
              />
            ) : null}
            {mode === "type.create" ? (
              <>
                <TextBox label="Type key" value={typeKey} onChange={setTypeKey} />
                <TextBox label="Singular title" value={typeTitle} onChange={setTypeTitle} />
                <TextBox label="Plural title" value={typePlural} onChange={setTypePlural} />
              </>
            ) : (
              <>
                {selected ? <Note>Editing {selected.title}</Note> : <Note>Select a record type first.</Note>}
                {mode !== "type.drop" ? <TextBox label="Field key" value={fieldKey} onChange={setFieldKey} /> : null}
                {mode === "field.rename" ? <TextBox label="New field key" value={newKey} onChange={setNewKey} /> : null}
                {mode === "field.add" || mode === "field.update" ? (
                  <>
                    <TextBox label="Field title" value={fieldTitle} onChange={setFieldTitle} />
                    <Select
                      label="Field type"
                      value={fieldType}
                      options={fieldTypes.data.fieldTypes.map((item) => ({ key: item.key, title: item.title }))}
                      onChange={setFieldType}
                    />
                    <Button
                      label={required ? "Required field" : "Optional field"}
                      onPress={() => setRequired((value) => !value)}
                    />
                    {!knownFieldType ? <Note>Choose one of the listed field types.</Note> : null}
                  </>
                ) : null}
              </>
            )}
            <Button
              label="Preview change"
              testID="schema-preview"
              disabled={!op || action.busy}
              why={!op ? "Pick a change first" : undefined}
              onPress={() => {
                if (op) {
                  const ops = [op];
                  void action.run<CapMap["schema.diff"]["out"]>("schema.diff", { ops }, "Preview ready").then((out) => {
                    if (out) {
                      setPreview(out);
                      setPreviewOps(ops);
                    }
                  });
                }
              }}
            />
            {preview && previewOps ? (
              <>
                <Note>
                  {preview.additive} additive; {preview.destructive} destructive; {preview.problems.length} problems.
                </Note>
                {preview.items.map((item) => (
                  <Row
                    key={item.itemKey}
                    id={`schema-diff-${item.itemKey}`}
                    title={item.summary}
                    note={`${item.destructive ? "Destructive" : "Additive"}${item.affectedRows === undefined ? "" : ` · ${item.affectedRows} rows`}`}
                  />
                ))}
                <Actions>
                  <Button
                    label="Discard preview"
                    onPress={() => {
                      setPreview(null);
                      setPreviewOps(null);
                    }}
                  />
                  <Button
                    label="Apply exact preview"
                    danger={preview.destructive > 0}
                    disabled={action.busy || preview.problems.length > 0}
                    onPress={() =>
                      void action
                        .run("schema.apply", exactSchemaApplyInput(preview, previewOps), "Record type updated")
                        .then((out) => {
                          if (out) {
                            setPreview(null);
                            setPreviewOps(null);
                          }
                        })
                    }
                  />
                </Actions>
              </>
            ) : null}
          </Group>
        </Dialog>
      ) : null}
      <Section title="Recent changes" count={changes.data.changes.length}>
        <Group>
          {changes.data.changes.length ? (
            changes.data.changes.map((change) => (
              <Row
                key={change.changeId}
                id={`schema-change-${change.changeId}`}
                title={change.summary}
                note={`${change.destructive ? "Destructive" : "Additive"} · ${new Date(change.at).toLocaleString()}`}
              />
            ))
          ) : (
            <Empty icon="doc">No changes yet</Empty>
          )}
        </Group>
      </Section>
      <Section title="Field Trash" count={trash.data.items.length}>
        <Group>
          {trash.data.items.length ? (
            trash.data.items.map((item, n) => (
              <Row
                key={`${item.type}:${item.field ?? n}`}
                id={`schema-trash-${n}`}
                title={`${item.type}${item.field ? `.${item.field}` : ""}`}
                note={`${item.rows} rows · Expires ${new Date(item.expiresAt).toLocaleDateString()}`}
                trailing={
                  item.field ? (
                    <Button
                      label="Restore"
                      onPress={() =>
                        void action.run(
                          "schema.restore_field",
                          { type: item.type, field: item.field },
                          "Field restored",
                        )
                      }
                    />
                  ) : null
                }
              />
            ))
          ) : (
            <Empty icon="doc">Nothing dropped</Empty>
          )}
        </Group>
      </Section>
      {action.note ? <Note>{action.note}</Note> : null}
    </View>
  );
}

type Label = CapMap["access.labels.list"]["out"]["labels"][number]["label"];
type ResourceType = CapMap["access.labels.set"]["in"]["resource"]["type"];
const RESOURCE_TYPES: readonly { key: ResourceType; title: string }[] = [
  { key: "space", title: "Space" },
  { key: "record_type", title: "Record type" },
  { key: "record", title: "Record" },
  { key: "project", title: "Project" },
  { key: "folder", title: "Folder" },
  { key: "file", title: "File" },
  { key: "channel", title: "Channel" },
  { key: "thread", title: "Thread" },
  { key: "inbox", title: "Inbox" },
  { key: "mailbox", title: "Mailbox" },
  { key: "vault_folder", title: "Vault folder" },
  { key: "vault_item", title: "Vault item" },
  { key: "agent", title: "Agent" },
  { key: "connector", title: "Connector" },
  { key: "connection", title: "Connection" },
  { key: "site", title: "Site" },
  { key: "form", title: "Form" },
  { key: "kit", title: "Kit" },
  { key: "computer", title: "Computer" },
  { key: "task", title: "Task" },
  { key: "run", title: "Run" },
  { key: "number", title: "Phone number" },
  { key: "domain", title: "Domain" },
  { key: "calendar", title: "Calendar" },
];
export function LabelsPage(): ReactElement {
  const data = useConsoleData();
  const list = useRead<CapMap["access.labels.list"]["out"]>("access.labels.list", {});
  const schema = useRead<Schema>("schema.describe", {});
  const [resourceType, setResourceType] = useState<ResourceType>("record_type");
  const resources = useRead<CapMap["access.lists"]["out"]>("access.lists", { type: resourceType, limit: 100 });
  const [resourceId, setResourceId] = useState("");
  const [label, setLabel] = useState<Label>("internal");
  const [labeling, setLabeling] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanType, setScanType] = useState("");
  const [suggestions, setSuggestions] = useState<CapMap["schema.sensitivity.scan"]["out"]["suggestions"]>([]);
  const refresh = (): void => {
    list.refresh();
    schema.refresh();
    resources.refresh();
  };
  const action = useAction(refresh);
  if (!list.data || !schema.data || !resources.data)
    return <ReadState error={list.error ?? schema.error ?? resources.error} retry={refresh} />;
  const labels = list.data.labels.map((item) => (
    <Row
      key={item.label}
      id={`console-label-${item.label}`}
      title={`${item.label[0]!.toUpperCase()}${item.label.slice(1)}`}
      note={`Rank ${item.rank} · AI providers ${item.providers} · ${item.syncToLaptop ? "Laptop sync allowed" : "No laptop sync"}`}
      selected={label === item.label}
      onPress={() => setLabel(item.label)}
    />
  ));
  const resourceOptions =
    resourceType === "space"
      ? [{ key: data.space.id, title: data.space.name }]
      : resourceType === "record_type"
        ? schema.data.types.map((type) => ({ key: type.key, title: type.title }))
        : resources.data.rows.map((row) => ({ key: row.id, title: row.title }));
  const setResourceLabel = (): void => {
    if (!resourceId) return;
    if (resourceType === "record_type") {
      void action.run("schema.set_label", { type: resourceId, label }, async () => {
        const after = (await data.call("schema.describe", {})) as Schema;
        if (after.types.find((type) => type.key === resourceId)?.label !== label)
          throw new Error("The record type did not show the new label.");
        return "Label updated";
      });
      return;
    }
    void action.run(
      "access.labels.set",
      { resource: { type: resourceType, id: resourceId }, label },
      "Label request accepted",
    );
  };
  return (
    <View testID="console-labels">
      <Section
        title="Labels"
        right={
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button label="Label a resource" testID="label-new" onPress={() => setLabeling(true)} />
            <Button label="Scan for sensitive data" testID="label-scan-open" onPress={() => setScanning(true)} />
          </View>
        }
      >
        <Group>{labels.length ? labels : <Empty icon="tag">No labels yet</Empty>}</Group>
      </Section>
      {labeling ? (
        <Dialog
          title="Label a resource"
          width={480}
          onClose={() => setLabeling(false)}
          actions={[{ label: "Close", onPress: () => setLabeling(false), testID: "sheet-cancel" }]}
        >
          <Group>
            <Select
              label="Resource type"
              value={resourceType}
              options={RESOURCE_TYPES}
              onChange={(value) => {
                setResourceType(value as ResourceType);
                setResourceId("");
              }}
            />
            <Select
              label="Resource"
              value={resourceId}
              options={resourceOptions}
              onChange={setResourceId}
              disabled={resourceOptions.length === 0}
            />
            {resourceOptions.length === 0 ? <Empty icon="search">Nothing of this type</Empty> : null}
            <Button
              label="Set label"
              testID="label-set"
              disabled={!resourceId || action.busy}
              why={!resourceId ? "Pick a record first" : undefined}
              onPress={setResourceLabel}
            />
          </Group>
        </Dialog>
      ) : null}
      {scanning ? (
        <Dialog
          title="Scan for sensitive data"
          width={480}
          onClose={() => setScanning(false)}
          actions={[{ label: "Close", onPress: () => setScanning(false), testID: "sheet-cancel" }]}
        >
          <Group>
            <Select
              label="Record type"
              value={scanType}
              options={schema.data.types.map((type) => ({ key: type.key, title: type.title }))}
              onChange={(value) => {
                setScanType(value);
                setSuggestions([]);
              }}
            />
            <Button
              label="Scan record type"
              testID="label-scan"
              disabled={!scanType || action.busy}
              onPress={() =>
                void action
                  .run<
                    CapMap["schema.sensitivity.scan"]["out"]
                  >("schema.sensitivity.scan", { type: scanType }, "Scan complete")
                  .then((out) => {
                    if (out) setSuggestions(out.suggestions);
                  })
              }
            />
            {suggestions.map((item) => (
              <Row
                key={item.field}
                id={`label-suggestion-${item.field}`}
                title={item.field}
                note={`${item.matches} ${item.kind} matches · Suggest ${item.suggestedLabel}${item.seal ? " and seal" : ""}`}
                trailing={
                  <Button
                    label={`Apply ${item.suggestedLabel}`}
                    disabled={action.busy}
                    onPress={() =>
                      void action.run(
                        "schema.set_label",
                        { type: scanType, field: item.field, label: item.suggestedLabel },
                        async () => {
                          const after = (await data.call("schema.describe", {})) as Schema;
                          if (
                            after.types
                              .find((type) => type.key === scanType)
                              ?.fields.find((field) => field.key === item.field)?.label !== item.suggestedLabel
                          )
                            throw new Error("The field did not show the suggested label.");
                          return "Field label updated";
                        },
                      )
                    }
                  />
                }
              />
            ))}
          </Group>
        </Dialog>
      ) : null}
      {action.note ? <Note>{action.note}</Note> : null}
    </View>
  );
}
