// Connecting a folder from the new app: the Files mount sheet over the page. For a folder an agent asked for, it is then shared with that agent; a person's own "open a folder" shares nothing.
import { createElement, useRef, useState } from "react";
import type { ReactElement } from "react";
import type { SurfaceCtx } from "../../../../ui/src/v2/surface.ts";
import type { ShellRuntime } from "../shell/providers/runtime.tsx";
import { MountSheets } from "../shell/providers/files-mounts.tsx";
import { shellInvoke } from "../shell/providers/local-folder-mount.ts";
import { shareWithAgents } from "../places/chats/conversation/dropshare.ts";
import type { SourceId } from "../places/files/mounts/model.ts";

type Folders = NonNullable<SurfaceCtx["folders"]>;
type Picked = Awaited<ReturnType<Folders["connect"]>>;

export function useFolderConnect(rt: ShellRuntime | null): { folders: Folders | undefined; sheet: ReactElement | null } {
  const [ask, setAsk] = useState<{ source: string; done(got: { folderId: string; name: string } | null): void } | null>(null);
  const live = useRef(rt);
  live.current = rt;
  const folders = useRef<Folders>({
    computer: shellInvoke() !== undefined,
    connect: async (source, agent): Promise<Picked> => {
      const got = await new Promise<{ folderId: string; name: string } | null>((done) => setAsk({ source, done }));
      const now = live.current;
      if (!got || !now) return null;
      if (!agent) return { ...got, shared: false };
      const shared = await shareWithAgents({ call: (cap, input) => now.call(cap, input) }, [{ type: "folder", id: got.folderId }], [{ id: agent, name: agent }], `folder-ask:${agent}`).then(
        () => true,
        () => false,
      );
      return { ...got, shared };
    },
  });
  const close = (got: { folderId: string; name: string } | null): void => {
    ask?.done(got);
    setAsk(null);
  };
  const sheet =
    rt && ask
      ? createElement(MountSheets, {
          rt,
          request: { kind: "mount", into: null, source: ask.source as SourceId },
          // the sheet closes itself right after a mount, so only a close without one says "nothing"
          onClose: () => queueMicrotask(() => close(null)),
          onChanged: () => undefined,
          onMounted: close,
        })
      : null;
  return { folders: rt ? folders.current : undefined, sheet };
}
