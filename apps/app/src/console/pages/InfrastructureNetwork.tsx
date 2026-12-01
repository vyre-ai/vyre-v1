import { useCallback, useEffect, useState } from "react";
import type { ReactElement } from "react";
import { View } from "react-native";
import type { CapMap } from "../../../../../generated/types.ts";
import { Row } from "../../../../../ui/src/Row/index.tsx";
import { Empty, Group, Section } from "../shell/ui.tsx";
import { Actions, Button, TextBox, Note, ReadState, useAction, useRead } from "./shared.tsx";
import { InlineConfirm } from "../../../../../ui/src/InlineConfirm/index.tsx";
import { LocalServices } from "./LocalServices.tsx";
const stateName = (state: string): string => state[0]!.toUpperCase() + state.slice(1);
type Review =
  | { kind: "domain"; domain: string }
  | { kind: "mode"; mode: "relay" | "own_domain" }
  | { kind: "renew"; host: string }
  | { kind: "remove"; serverId: string; name: string };
export function Network(): ReactElement {
  const status = useRead<CapMap["network.status"]["out"]>("network.status");
  const endpoints = useRead<CapMap["network.endpoints"]["out"]>("network.endpoints");
  const hosts = useRead<CapMap["network.public_hostnames"]["out"]>("network.public_hostnames");
  const servers = useRead<CapMap["network.servers"]["out"]>("network.servers");
  const [domain, setDomain] = useState(""),
    [review, setReview] = useState<Review | null>(null),
    [dns, setDns] = useState<CapMap["network.domain_set"]["out"] | null>(null);
  const refresh = useCallback((): void => {
    status.refresh();
    endpoints.refresh();
    hosts.refresh();
    servers.refresh();
  }, [status.refresh, endpoints.refresh, hosts.refresh, servers.refresh]);
  useEffect(() => {
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, [refresh]);
  const action = useAction(refresh);
  const confirm = async (): Promise<void> => {
    if (!review) return;
    let out: unknown;
    if (review.kind === "domain")
      out = await action.run<CapMap["network.domain_set"]["out"]>(
        "network.domain_set",
        { domain: review.domain },
        (result) => {
          setDns(result);
          return result.dnsOk
            ? "DNS verified. Domain change requested; refresh to check the observed address and certificate."
            : "DNS is not verified yet. Configure the records below, then check again.";
        },
      );
    if (review.kind === "mode")
      out = await action.run(
        "network.relay_set",
        { mode: review.mode },
        "Address mode requested. Check endpoints and ingress before relying on the new address.",
      );
    if (review.kind === "renew")
      out = await action.run(
        "network.certificate_renew",
        { host: review.host },
        "Certificate renewal requested. Refresh to check the reported certificate state.",
      );
    if (review.kind === "remove")
      out = await action.run(
        "network.server_remove",
        { serverId: review.serverId },
        "Server removal requested. The row remains until the connection manager confirms removal.",
      );
    if (out) setReview(null);
  };
  return (
    <View testID="console-network-infra">
      <Section title="Address and network">
        <Group>
          {status.data ? (
            <>
              <Row
                id="network-address"
                title={status.data.address || "No address reported"}
                note={`${status.data.mode === "relay" ? "Relay" : "Own domain"} · Public access ${status.data.publicIngress ? "enabled" : "disabled"}`}
              />
              <Row
                id="network-cert"
                title="Certificate"
                note={`${status.data.certificate.host} · ${stateName(status.data.certificate.state)}${status.data.certificate.expiresAt ? ` · Expires ${new Date(status.data.certificate.expiresAt).toLocaleString()}` : ""}`}
                trailing={
                  <Button
                    label="Renew…"
                    disabled={action.busy}
                    onPress={() => setReview({ kind: "renew", host: status.data!.certificate.host })}
                  />
                }
              />
              <Actions>
                <Button
                  label={status.data.mode === "relay" ? "Use own domain…" : "Use relay…"}
                  disabled={action.busy}
                  onPress={() =>
                    setReview({ kind: "mode", mode: status.data!.mode === "relay" ? "own_domain" : "relay" })
                  }
                />
                <Button
                  label="Check public access"
                  disabled={action.busy}
                  onPress={() =>
                    void action.run<CapMap["network.ingress_check"]["out"]>(
                      "network.ingress_check",
                      {},
                      (result) =>
                        `${result.reachable ? "The server reports public access as reachable." : "The server reports public access as unavailable."}${result.detail ? ` ${result.detail}` : ""}`,
                    )
                  }
                />
              </Actions>
            </>
          ) : (
            <ReadState error={status.error} retry={refresh} />
          )}
          <TextBox label="Own domain" value={domain} onChange={setDomain} testID="infra-network-domain" />
          <Actions>
            <Button
              label="Review domain…"
              disabled={action.busy || !domain.trim()}
              onPress={() => setReview({ kind: "domain", domain: domain.trim() })}
            />
            <Button label="Refresh" onPress={refresh} />
          </Actions>
          {dns ? (
            <>
              {dns.records.map((record, index) => (
                <Row
                  key={index}
                  id={`network-dns-${index}`}
                  title={`${record.type} ${record.name}`}
                  note={record.value}
                />
              ))}
              {!dns.records.length && !dns.dnsOk ? (
                <Note>The server did not provide DNS instructions. Check the domain with your server operator.</Note>
              ) : null}
            </>
          ) : null}
          {review ? (
            <>
              <Note>
                {review.kind === "domain"
                  ? `Use ${review.domain} as this Space’s address? Verify DNS before switching devices.`
                  : review.kind === "mode"
                    ? `Switch this Space to ${review.mode === "relay" ? "the relay" : "its own domain"}? Active connections may reconnect.`
                    : review.kind === "renew"
                      ? `Request certificate renewal for ${review.host}?`
                      : `Remove ${review.name}? Its workloads may stop. The Space server cannot be removed.`}
              </Note>
              <InlineConfirm
                question="Confirm this change?"
                confirmLabel="Confirm change"
                confirmTestID="infra-network-confirm"
                disabled={action.busy}
                danger={review.kind === "remove"}
                onConfirm={() => confirm()}
                onCancel={() => setReview(null)}
              />
            </>
          ) : null}
          {action.note ? <Note>{action.note}</Note> : null}
        </Group>
      </Section>
      <Section title="Recent changes">
        <Group>
          {status.data?.commands?.length ? (
            status.data.commands.map((command, index) => (
              <Row
                key={`${command.at}-${index}`}
                id={`network-command-${index}`}
                title={`${command.kind.replaceAll("_", " ")} · ${command.target}`}
                note={`${command.state === "failed" ? "Failed" : command.state === "pending" ? "Pending" : "Applied"} · ${new Date(command.at).toLocaleString()}${command.detail ? ` · ${command.detail}` : ""}`}
              />
            ))
          ) : (
            <Empty icon="doc">No changes yet</Empty>
          )}
        </Group>
      </Section>
      <Section title="Endpoints">
        <Group>
          {endpoints.data ? (
            endpoints.data.endpoints.length ? (
              endpoints.data.endpoints.map((endpoint, index) => (
                <Row
                  key={index}
                  id={`network-endpoint-${index}`}
                  title={`${stateName(endpoint.kind)} · ${endpoint.url}`}
                  note={`${stateName(endpoint.health)}${endpoint.rttMs !== undefined ? ` · ${endpoint.rttMs} ms` : ""}`}
                />
              ))
            ) : (
              <Empty icon="doc">No endpoints reported</Empty>
            )
          ) : (
            <ReadState error={endpoints.error} retry={endpoints.refresh} />
          )}
        </Group>
      </Section>
      <Section title="Public hostnames">
        <Group>
          {hosts.data ? (
            hosts.data.hosts.length ? (
              hosts.data.hosts.map((host) => (
                <Row
                  key={`${host.kind}-${host.host}`}
                  id={`network-host-${host.host}`}
                  title={host.host}
                  note={`${host.kind} · ${stateName(host.certificate)}`}
                />
              ))
            ) : (
              <Empty icon="doc">No public hostnames reported</Empty>
            )
          ) : (
            <ReadState error={hosts.error} retry={hosts.refresh} />
          )}
        </Group>
      </Section>
      <LocalServices />
    </View>
  );
}
