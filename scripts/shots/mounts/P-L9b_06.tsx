// Mount for P-L9b_06: Needs you (the default) or the helper chat (?screen=helper), over the Northwind sample Space. Needs you takes ?v=harbor for Harbor Studio (nothing waiting)
// and ?sel=n1 to open a request (n1 approve with a table, n2 review with an excerpt, n3 blocked on a login, n6 a problem report, n7 blocked on a sign-in). The helper chat takes
// ?v=running for a helper that is still working. Every control works against the sample replica: Approve and Send back leave the list, Snooze and Take change it, Stop closes
// the helper. ?left=1 adds what agents left undone, last in the list. All rows are drawn (no scroll window) so a screenshot shows the whole list. A window narrower than 640 px shows one column at a time.
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { View } from "react-native";
import { HelperChat } from "../../../apps/app/src/places/chats/helper/HelperChat.tsx";
import { createSample as createHelperSample } from "../../../apps/app/src/places/chats/helper/sample.ts";
import { NeedsYou } from "../../../apps/app/src/places/chats/needsyou/NeedsYou.tsx";
import { SAMPLE_NOW, createSample as createNeedsSample } from "../../../apps/app/src/places/chats/needsyou/sample.ts";
import type { UndoneLine } from "../../../apps/app/src/places/chats/needsyou/NotDone.tsx";

const undone = (id: string, hours: number, l: Partial<UndoneLine>): UndoneLine => ({
  id,
  agentId: "agt_billing",
  threadId: "c3",
  what: "refused",
  times: 1,
  at: SAMPLE_NOW - hours * 3_600_000,
  fromOutside: false,
  ...l,
});
const LEFT: readonly UndoneLine[] = [
  undone("l1", 1, { words: "Email the price list to a new address", why: "Only with a yes: Send a message", times: 3 }),
  undone("l2", 3, { words: "Share the invoices folder", why: "Only with a yes: Give access", fromOutside: true }),
  undone("l3", 5, { what: "answer", words: "Which price list should the new customers get?" }),
];

export const title = "Needs you and the helper chat";

export default function Mount(): ReactNode {
  // The query is read after mount: the static export renders the first frame without it, and the client must render that same frame or React leaves the exported markup behind.
  const [search, setSearch] = useState<string | null>(null);
  useEffect(() => setSearch((globalThis as { location?: { search?: string } }).location?.search ?? ""), []);
  const params = useMemo(() => new URLSearchParams(search ?? ""), [search]);
  const helper = params.get("screen") === "helper";
  const v = params.get("v");
  const left = params.has("left");
  const sel = params.get("sel") ?? undefined;
  const needs = useMemo(() => createNeedsSample(v === "harbor" ? "harbor" : "northwind", left ? { left: LEFT } : {}), [v, left]);
  const helperSample = useMemo(() => createHelperSample(v === "running" ? "running" : "done"), [v]);
  if (search === null) return <View style={{ flex: 1, backgroundColor: "var(--win)" as string }} />;
  return (
    <View style={{ flex: 1, backgroundColor: "var(--win)" as string }}>
      {helper ? (
        <HelperChat data={helperSample.data} />
      ) : (
        <NeedsYou data={needs.data} window={{ start: 0, end: 500 }} {...(sel ? { initialSelected: sel } : {})} />
      )}
    </View>
  );
}
