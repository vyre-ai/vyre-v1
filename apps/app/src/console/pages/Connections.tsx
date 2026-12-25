import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { Linking, View } from "react-native";
import type { CapMap } from "../../../../../generated/types.ts";
import { ObjectSection } from "../../../../../ui/src/ObjectPage/index.tsx";
import { Row } from "../../../../../ui/src/Row/index.tsx";
import { ObjectList } from "../objects/ObjectList.tsx";
import { useIdentityName } from "../objects/names.ts";
import { useConsoleData } from "../shell/data.tsx";
import { Empty, Group, Section } from "../shell/ui.tsx";
import { Help, Button, TextBox, Note, ReadState, Select, attempt, useAction, useRead } from "./shared.tsx";
import { safeProviderUrl, useIntegrationRows } from "./integration-data.ts";
import { scopeTokens, selectedVaultHandles } from "./integration-model.ts";
import { IntegrationObject } from "./integration-object.tsx";
import { Quiet } from "../../../../../ui/src/States/Quiet.tsx";
type Connection = CapMap["connections.get"]["out"]["connection"];
type Connector = CapMap["connectors.get"]["out"]["connector"];
type VaultItem = CapMap["vault.items.list"]["out"]["items"][number];
export function ConnectionsPage({ initialId }: { initialId?: string } = {}): ReactElement {
  const data = useConsoleData(),
    [whose, setWhose] = useState("all"),
    [selected, setSelected] = useState(initialId ?? ""),
    [creating, setCreating] = useState(false);
  const list = useIntegrationRows<Connection>("connections.list", "connections", { whose }),
    connectors = useIntegrationRows<Connector>("connectors.list", "connectors");
  useEffect(() => setSelected(initialId ?? ""), [initialId]);
  const open = (id: string) => {
      setSelected(id);
      setCreating(false);
      data.nav.openPage("connections", { connectionId: id });
    },
    back = () => {
      setSelected("");
      setCreating(false);
      list.refresh();
      data.nav.openPage("connections");
    };
  if (creating) return <NewConnection onBack={back} onCreated={open} />;
  if (selected) return <ConnectionObject key={selected} id={selected} onBack={back} />;
  if (!list.ready) return <ReadState error={list.error} retry={list.refresh} />;
  return (
    <View testID="console-connections">
      <Section
        title="Connections"
        count={list.rows.length}
        right={<Button label="Connect account" testID="connection-new" onPress={() => setCreating(true)} />}
      >
        <Select
          label="Show connections"
          value={whose}
          options={[
            { key: "all", title: "Mine and Space" },
            { key: "mine", title: "My accounts" },
            { key: "space", title: "Space accounts" },
          ]}
          onChange={setWhose}
        />
        <ObjectList
          rows={list.rows.map((row) => ({
            id: row.connectionId,
            title: row.title,
            note: `${connectors.rows.find((connector) => connector.key === row.connector)?.title ?? "Connector"} · ${row.state.replaceAll("_", " ")} · ${row.owner.kind === "space" ? "Space" : "Personal"}`,
            actions: [],
          }))}
          selectedId={null}
          onOpen={(row) => open(row.id)}
          pagination={list.pagination}
          empty="No connected accounts."
          testID="connections-list"
        />
      </Section>
      {list.error ? <Note>{list.error}</Note> : null}
    </View>
  );
}
export function VaultReference({
  name,
  description,
  value,
  onChange,
}: {
  name: string;
  description: string;
  value: string;
  onChange(value: string): void;
}): ReactElement {
  const [q, setQ] = useState(""),
    list = useIntegrationRows<VaultItem>("vault.items.list", "items", { q });
  // every item in this list may be used: the Vault ladder starts at "use", and "view" is above it
  const usable = list.rows;
  const options = usable.flatMap((item) => [
    { key: item.handle, title: item.name },
    ...item.fieldKeys
      .filter((key) => /^[A-Za-z0-9_]+$/.test(key))
      .map((key) => ({ key: item.handle + "." + key, title: item.name + " · " + key })),
  ]);
  return (
    <View>
      <TextBox
        label={"Find Vault item for " + name}
        testID={"connection-vault-" + name + "-search"}
        value={q}
        onChange={setQ}
      />
      <Note>{description} Credentials stay in the Vault.</Note>
      {list.ready ? (
        <Select
          label={"Vault item for " + name}
          value={value}
          options={[{ key: "", title: "Choose a Vault item or field" }, ...options]}
          onChange={(next) => {
            if (!next) {
              onChange("");
              return;
            }
            try {
              selectedVaultHandles([{ name }], { [name]: next }, usable);
              onChange(next);
            } catch {
              /* an unavailable option cannot be selected */
            }
          }}
        />
      ) : (
        <ReadState error={list.error} retry={list.refresh} />
      )}
      {list.pagination.next ? (
        <Button label="Load more Vault items" disabled={list.pagination.busy} onPress={list.pagination.onMore} />
      ) : null}
      {list.ready && !usable.length ? <Empty icon="doc">No usable Vault items match</Empty> : null}
    </View>
  );
}
function ProviderSignIn({ url }: { url: string }): ReactElement {
  const [error, setError] = useState("");
  let safe = "";
  try {
    safe = safeProviderUrl(url);
  } catch {}
  return (
    <ObjectSection title="Provider sign-in">
      <Note>
        {safe
          ? "Continue at the provider to finish connecting. Returning here does not imply sign-in succeeded; refresh or test the connection afterward."
          : "The provider did not return a secure sign-in address. Try reconnecting."}
      </Note>
      {safe ? (
        <Button
          label="Continue to provider"
          testID="connection-provider-open"
          onPress={() => void Linking.openURL(safe).catch(() => setError("Couldn’t open the provider. Try again."))}
        />
      ) : null}
      {error ? <Note>{error}</Note> : null}
    </ObjectSection>
  );
}
export function NewConnection({
  onBack,
  onCreated,
  initialKey,
}: {
  onBack(): void;
  onCreated(id: string): void;
  initialKey?: string;
}): ReactElement {
  const list = useIntegrationRows<Connector>("connectors.list", "connectors", { state: "live" }),
    [key, setKey] = useState(initialKey ?? ""),
    [title, setTitle] = useState(""),
    [scopes, setScopes] = useState(""),
    [handles, setHandles] = useState<Record<string, string>>({}),
    [created, setCreated] = useState<CapMap["connections.create"]["out"] | null>(null);
  const query = useRead<CapMap["connectors.get"]["out"]>("connectors.get", { key }, { enabled: !!key }),
    action = useAction(() => undefined);
  const row = query.data?.connector;
  const valid = !!row && !!title.trim() && row.secrets.every((secret) => !!handles[secret.name]);
  return (
    <View testID="connection-create-object">
      <IntegrationObject
        id="new-connection"
        name="Connect account"
        kind="Connection"
        status={created?.connection.state ?? "Not connected"}
        parent="Connected apps"
        onBack={onBack}
      >
        {created ? (
          <>
            {created.authUrl ? <ProviderSignIn url={created.authUrl} /> : null}
            <ObjectSection title="Connection created">
              <Note>
                {created.connection.state === "active"
                  ? "The connection was created. Test it to check provider health."
                  : "The connection is pending. Finish the provider setup, then test it."}
              </Note>
              <Button
                label="Open connection"
                testID="connection-open-created"
                onPress={() => onCreated(created.connection.connectionId)}
              />
            </ObjectSection>
          </>
        ) : (
          <ObjectSection title="Account">
            {list.ready ? (
              <Select
                label="Connector"
                value={key}
                options={[
                  { key: "", title: "Choose a live connector" },
                  ...list.rows.map((connector) => ({ key: connector.key, title: connector.title })),
                ]}
                onChange={(value) => {
                  setKey(value);
                  setHandles({});
                  setScopes("");
                }}
              />
            ) : (
              <ReadState error={list.error} retry={list.refresh} />
            )}
            {list.pagination.next ? (
              <Button label="Load more connectors" disabled={list.pagination.busy} onPress={list.pagination.onMore} />
            ) : null}
            <TextBox label="Account name" testID="connection-title" value={title} onChange={setTitle} />
            {row ? (
              <>
                <Select
                  label="Ownership"
                  value={row.scope}
                  options={[{ key: row.scope, title: row.scope === "space" ? "This Space" : "My account" }]}
                  onChange={() => undefined}
                />
                <Note>
                  {row.scope === "space"
                    ? "This connector creates a Space account. Integration managers can manage it."
                    : "This connector creates your own account. Other people cannot view your personal connection."}
                </Note>
                {
                  // ui-rows-lint: not a list (credential-reference form fieldsets use authorized Vault metadata without revealing values)
                  row.secrets.map((secret) => (
                    <VaultReference
                      key={secret.name}
                      name={secret.name}
                      description={secret.description}
                      value={handles[secret.name] ?? ""}
                      onChange={(value) => setHandles((current) => ({ ...current, [secret.name]: value }))}
                    />
                  ))
                }
                <TextBox
                  label="Provider scopes (comma separated)"
                  testID="connection-scopes"
                  value={scopes}
                  onChange={setScopes}
                />
                <Help>Use scopes your provider supports.</Help>
              </>
            ) : key ? (
              <ReadState error={query.error} retry={query.refresh} />
            ) : null}
            <Button
              label="Create connection"
              testID="connection-create"
              disabled={!valid || action.busy}
              why={!valid ? "Fill in the required fields" : undefined}
              onPress={() => {
                if (row)
                  void action
                    .run<
                      CapMap["connections.create"]["out"]
                    >("connections.create", { connector: row.key, title: title.trim(), ownerKind: row.scope, secrets: handles, scopes: scopeTokens(scopes), idempotencyKey: attempt() }, "Connection created")
                    .then((out) => {
                      if (out) setCreated(out);
                    });
              }}
            />
            {action.note ? <Note>{action.note}</Note> : null}
          </ObjectSection>
        )}
      </IntegrationObject>
    </View>
  );
}
export function ConnectionObject({ id, onBack }: { id: string; onBack(): void }): ReactElement {
  const data = useConsoleData(),
    query = useRead<CapMap["connections.get"]["out"]>("connections.get", { connectionId: id }),
    connector = useRead<CapMap["connectors.get"]["out"]>(
      "connectors.get",
      { key: query.data?.connection.connector },
      { enabled: !!query.data },
    );
  const [name, setName] = useState(""),
    [scopes, setScopes] = useState(""),
    [editing, setEditing] = useState(false),
    [health, setHealth] = useState<CapMap["connections.test"]["out"] | null>(null),
    [authUrl, setAuthUrl] = useState(""),
    [reconnectNotice, setReconnectNotice] = useState("");
  const owner = useIdentityName({ kind: "person", id: query.data?.connection.owner.id ?? "" });
  const action = useAction(query.refresh);
  useEffect(() => {
    if (query.data && !editing) {
      setName(query.data.connection.title);
      setScopes(query.data.connection.scopes.join(", "));
    }
  }, [query.data, editing]);
  if (!query.data) return <ReadState error={query.error} retry={query.refresh} />;
  const row = query.data.connection,
    mutable = row.owner.kind === "space" || row.owner.id === data.me.id;
  return (
    <View testID="connection-object">
      <IntegrationObject
        id={id}
        name={row.title}
        kind="Connection"
        status={row.state.replaceAll("_", " ")}
        owner={row.owner.kind === "space" ? data.space.name : owner}
        parent="Connected apps"
        onBack={onBack}
        actions={[
          { id: "test", label: "Test connection", destructive: false },
          ...(mutable
            ? [
                { id: "pause", label: row.state === "paused" ? "Resume" : "Pause", destructive: false },
                { id: "reconnect", label: "Reconnect", destructive: false },
                { id: "delete", label: "Delete connection", destructive: true },
              ]
            : []),
        ]}
        impacts={{
          delete: `Delete ${row.title}? Its credentials remain in Vault, but this account connection and pending sign-in stop. Automations and syncs using it may fail.`,
        }}
        onAction={async (key) => {
          if (key === "test") {
            const out = await action.run<CapMap["connections.test"]["out"]>(
              "connections.test",
              { connectionId: id },
              "Connection test complete",
            );
            if (out) setHealth(out);
            return !!out;
          }
          if (key === "pause")
            return !!(await action.run(
              row.state === "paused" ? "connections.resume" : "connections.pause",
              { connectionId: id },
              row.state === "paused" ? "Connection resumed" : "Connection paused",
            ));
          if (key === "reconnect") {
            setAuthUrl("");
            setReconnectNotice("");
            const out = await action.run<CapMap["connections.reconnect"]["out"]>(
              "connections.reconnect",
              { connectionId: id },
              "Reconnect started",
            );
            if (out) {
              if (out.authUrl) setAuthUrl(out.authUrl);
              else
                setReconnectNotice(
                  "Restore the credential in its existing Vault item, then test this connection. Reconnect stays pending until the provider check succeeds.",
                );
            }
            return !!out;
          }
          if (key === "delete") {
            const out = await action.run("connections.delete", { connectionId: id }, "Connection deleted");
            if (out) onBack();
            return !!out;
          }
          return false;
        }}
      >
        <ObjectSection title="Account">
          <Group>
            {connector.data ? <Row title="Connector" note={connector.data.connector.title} /> : <Quiet size={16} />}
            <Row title="Owner" note={row.owner.kind === "space" ? data.space.name : owner} />
            <Row title="Scopes" note={row.scopes.join(", ") || "Provider defaults"} />
            <Row title="Last sync" note={row.lastSyncAt ? new Date(row.lastSyncAt).toLocaleString() : "Never"} />
          </Group>
        </ObjectSection>
        {mutable ? (
          <ObjectSection title="Account settings">
            <TextBox
              label="Account name"
              testID="connection-edit-title"
              value={name}
              onChange={(value) => {
                setEditing(true);
                setName(value);
              }}
            />
            <TextBox
              label="Provider scopes (comma separated)"
              testID="connection-edit-scopes"
              value={scopes}
              onChange={(value) => {
                setEditing(true);
                setScopes(value);
              }}
            />
            <Button
              label="Save account settings"
              testID="connection-save"
              disabled={!name.trim() || action.busy || !editing}
              onPress={() =>
                void action
                  .run(
                    "connections.update",
                    { connectionId: id, title: name.trim(), scopes: scopeTokens(scopes) },
                    "Account settings saved",
                  )
                  .then((out) => {
                    if (out) setEditing(false);
                  })
              }
            />
          </ObjectSection>
        ) : null}
        {health ? (
          <ObjectSection title="Provider health">
            <Note>
              {health.state === "healthy" ? "Healthy" : health.state === "degraded" ? "Degraded" : "Down"}
              {health.latencyMs !== undefined ? " · " + health.latencyMs + " ms" : ""}
            </Note>
            {health.detail ? <Note>{health.detail}</Note> : null}
          </ObjectSection>
        ) : null}
        {authUrl ? <ProviderSignIn url={authUrl} /> : null}
        {reconnectNotice ? <Note>{reconnectNotice}</Note> : null}
        {action.note ? <Note>{action.note}</Note> : null}
      </IntegrationObject>
    </View>
  );
}
