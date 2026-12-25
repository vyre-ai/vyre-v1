// The file route reuses the shared viewer over the signed-in Space capability door.
import { openIn } from "../tabs/open-how.ts";
import { useMemo, useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { attemptKey } from "./files-review.ts";
import { States } from "../../../../../ui/src/States/index.tsx";
import { FileViewer } from "../../places/files/viewer/FileViewer.tsx";
import { FilesViewerDataProvider } from "../../places/files/viewer/data.tsx";
import type { FilesViewerData } from "../../places/files/viewer/data.tsx";
import { nameLookup } from "./records-live.ts";
import { openAsk } from "./ask.ts";
import { FolderShareSheet } from "./files-share.tsx";
import { SignDataProvider } from "../../places/files/sign/data.tsx";
import type { SignData } from "../../places/files/sign/data.tsx";
import { notices } from "../noticeslot/model.ts";
import { GATE, allows } from "../session/gates.ts";
import type { ShellRuntime } from "./runtime.tsx";
import { NO_AGENT_ID } from "../../../../../lib/agent-kind.ts";

export function FileDetail({ rt, fileId }: { rt: ShellRuntime; fileId: string }): ReactElement {
  const [error, setError] = useState("");
  const [sharing, setSharing] = useState<{ id: string; name: string } | null>(null);
  // Ask is a dropdown of every agent the person can use: their assistant first, then the named agents.
  const live = useSyncExternalStore(rt.principals.subscribe, rt.principals.getSnapshot, rt.principals.getSnapshot);
  const agents = useMemo(() => {
    const others =
      live.status === "ready"
        ? live.data
            .filter((p) => p.kind === "agent" && p.id !== rt.assistant.id)
            .map((p) => ({ id: p.id, name: p.name }))
        : [];
    return rt.assistant.id === NO_AGENT_ID ? others : [{ ...rt.assistant, assistant: true }, ...others];
  }, [live, rt.assistant]);
  const data = useMemo<FilesViewerData>(
    () => ({
      call: rt.call,
      name: nameLookup(rt),
      clock: rt.clock,
      agents,
      openFile: (id) => rt.open({ subject: { type: "file", id } }),
      openUrl: (url) => rt.openUrl(url),
      ...(rt.putBlob ? { putBlob: rt.putBlob } : {}),
      openFileTab: (id, background) =>
        openIn(background ? "behind" : "tab", () => rt.open({ subject: { type: "file", id } })),
      ask: (agentId, _mode, about) => openAsk(rt, agentId, about),
      // no one to share with in a Personal Space: no door, so no Share item
      ...(rt.space.kind !== "personal" ? { share: (id: string, name: string) => setSharing({ id, name }) } : {}),
    }),
    [rt, agents],
  );
  const signData = useMemo<SignData>(
    () => ({
      call: rt.call,
      clock: rt.clock,
      ...(rt.baseUrl ? { origin: rt.baseUrl } : {}),
      canSend: allows(rt, GATE.sendSignature),
      openFile: (id) => rt.open({ subject: { type: "file", id } }),
      say: (t) => notices.pass(t),
    }),
    [rt],
  );
  if (error) return <States kind="error" message={error} retryable onRetry={() => setError("")} />;
  return (
    <FilesViewerDataProvider value={data}>
      <SignDataProvider value={signData}>
        <FileViewer key={fileId} fileId={fileId} />
      </SignDataProvider>
      {sharing ? (
        <FolderShareSheet
          rt={rt}
          folderId={sharing.id}
          resource={{ type: "file", id: sharing.id, name: sharing.name }}
          onClose={() => setSharing(null)}
        />
      ) : null}
    </FilesViewerDataProvider>
  );
}
