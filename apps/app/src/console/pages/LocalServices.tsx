// Console, Network, Services on this server (rc.48): the apps that run on the same computer as this server (a document studio, say) that AI tools and automations may call. A Space admin allows each
// one by its address (network.local_service_add); only what is listed can be reached, and everything else on this computer or network stays closed. The key such an app needs goes in the Vault.
import { useState } from "react";
import type { ReactElement } from "react";
import type { CapMap } from "../../../../../generated/types.ts";
import { InlineConfirm } from "../../../../../ui/src/InlineConfirm/index.tsx";
import { Row } from "../../../../../ui/src/Row/index.tsx";
import { Empty, Group, Section } from "../shell/ui.tsx";
import { Actions, Button, Note, ReadState, TextBox, useAction, useRead } from "./shared.tsx";

type Service = CapMap["network.local_services"]["out"]["services"][number];

/** The line under a service: its name when it has one, and when it was allowed (who is in the audit log). */
export function serviceNote(s: Pick<Service, "label" | "addedAt">): string {
  return `${s.label ? `${s.label} · ` : ""}Allowed on ${new Date(s.addedAt).toLocaleDateString()}`;
}

export function LocalServices(): ReactElement {
  const list = useRead<CapMap["network.local_services"]["out"]>("network.local_services");
  const [address, setAddress] = useState("");
  const [label, setLabel] = useState("");
  const [removing, setRemoving] = useState<Service | null>(null);
  const action = useAction(list.refresh);
  const add = async (): Promise<void> => {
    const out = await action.run<CapMap["network.local_service_add"]["out"]>(
      "network.local_service_add",
      { address: address.trim(), ...(label.trim() ? { label: label.trim() } : {}) },
      (r) => (r.added ? `${r.service.address} is allowed.` : `${r.service.address} was already allowed.`),
    );
    if (out) {
      setAddress("");
      setLabel("");
    }
  };
  const remove = async (): Promise<void> => {
    if (!removing) return;
    const out = await action.run("network.local_service_remove", { serviceId: removing.serviceId }, "Removed.");
    if (out) setRemoving(null);
  };
  return (
    <Section title="Services on this server">
      <Group>
        <Note>
          Apps that run on the same computer as this server, such as a document studio. Allow one here and AI tools and
          automations can call it. Only what is listed can be reached. Keep its access key in the Vault.
        </Note>
        {list.data ? (
          list.data.services.length ? (
            list.data.services.map((s) => (
              <Row
                key={s.serviceId}
                id={`local-service-${s.serviceId}`}
                title={s.address}
                note={serviceNote(s)}
                trailing={
                  <Button
                    label="Remove…"
                    disabled={action.busy}
                    testID={`local-service-remove-${s.serviceId}`}
                    onPress={() => setRemoving(s)}
                  />
                }
              />
            ))
          ) : (
            <Empty icon="doc">No services allowed yet</Empty>
          )
        ) : (
          <ReadState error={list.error} retry={list.refresh} />
        )}
        <TextBox
          label="Address"
          value={address}
          onChange={setAddress}
          testID="local-service-address"
          hint="Like http://host.docker.internal:4460. Include the port. Add a path to allow only part of it."
        />
        <TextBox label="Name (optional)" value={label} onChange={setLabel} testID="local-service-label" />
        <Actions>
          <Button
            label="Allow"
            testID="local-service-add"
            disabled={action.busy || !address.trim()}
            onPress={() => void add()}
          />
        </Actions>
        {removing ? (
          <>
            <Note>{`Stop allowing ${removing.address}? Anything that uses it stops working.`}</Note>
            <InlineConfirm
              question="Remove this service?"
              confirmLabel="Remove"
              confirmTestID="local-service-remove-confirm"
              disabled={action.busy}
              danger
              onConfirm={() => remove()}
              onCancel={() => setRemoving(null)}
            />
          </>
        ) : null}
        {action.note ? <Note>{action.note}</Note> : null}
      </Group>
    </Section>
  );
}
