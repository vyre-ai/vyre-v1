// Console > Space > Start fresh: the owner reads what goes and what stays, types the company name and presses once (agents.fresh_start.preview and run). While it runs the page asks how far it is; the
// button is not there then, because a press after it has finished starts another one and deletes the new agents too.
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { View } from "react-native";
import type { CapMap } from "../../../../../generated/types.ts";
import { Row } from "../../../../../ui/src/Row/index.tsx";
import { InlineConfirm } from "../../../../../ui/src/InlineConfirm/index.tsx";
import { errorSentence } from "../../errors/details.ts";
import { Group, Section } from "../shell/ui.tsx";
import { useConsoleData } from "../shell/data.tsx";
import { Button, Note, ReadState, TextBox, useRead } from "./shared.tsx";
import { deleteDate } from "./SpaceDelete.tsx";

type Preview = CapMap["agents.fresh_start.preview"]["out"] & {
  last?: { startedAt: number; doneAt?: number; agentsLeft: number; chatsLeft: number };
};

const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const running = (p: Preview | undefined): boolean => p?.last !== undefined && p.last.doneAt === undefined;

function What({ p }: { p: Preview }): ReactElement {
  const [files, setFiles] = useState(false);
  const moved = p.files.filter((f) => f.from !== undefined && f.to !== undefined);
  const unnamed = p.files.length - moved.length;
  const notes = [
    p.agents.assistants > 0 ? `${p.agents.assistants} of them ${p.agents.assistants === 1 ? "is an Assistant" : "are Assistants"}` : "",
    p.agents.inTrash > 0 ? `${p.agents.inTrash} ${p.agents.inTrash === 1 ? "is" : "are"} in Trash` : "",
  ].filter(Boolean);
  return (
    <>
      <Section title="What goes, for good">
        <Group>
          <Row id="goes-agents" title={count(p.agents.go, "agent")} {...(notes.length ? { note: notes.join(", ") } : {})} />
          <Row id="goes-chats" title={`${count(p.chat.chats, "chat")} and ${count(p.chat.channels, "channel")}`} note={count(p.chat.messages, "message")} />
          {p.memory.go > 0 ? <Row id="goes-memory" title={`${count(p.memory.go, "thing")} agents remember`} /> : null}
          {p.filesGo > 0 ? <Row id="goes-files" title={`${count(p.filesGo, "file")} Vyre made for its agents`} /> : null}
          {p.computers.folders > 0 ? (
            <Row
              id="goes-folders"
              title={`${count(p.computers.folders, "folder")}: people’s own folders on agents’ computers`}
              note={`Belonging to ${count(p.computers.people, "person", "people")}. Copy out what you want to keep first.`}
            />
          ) : null}
        </Group>
      </Section>
      <Section title="What stays">
        <Group>
          <Row id="stays-people" title="People, roles and sign-ins" />
          <Row id="stays-records" title="Records" />
          <Row
            id="stays-files"
            title="Files"
            {...(p.files.length ? { note: `${count(p.files.length, "file")} in agents’ folders move to a folder of the person who kept them` } : {})}
            {...(moved.length ? { trailing: <Button label={files ? "Hide" : "Show where"} testID="fresh-files" onPress={() => setFiles(!files)} /> } : {})}
          />
          {files ? moved.map((f) => <Row key={f.fileId} id={`moves-${f.fileId}`} title={f.from!} note={`Moves to ${f.to!}`} />) : null}
          {files && unnamed > 0 ? <Row id="moves-unnamed" title={`${count(unnamed, "file")} you may not open also move`} /> : null}
          {p.memory.stay > 0 ? <Row id="stays-memory" title={`${count(p.memory.stay, "thing")} people told Vyre`} /> : null}
          <Row id="stays-backup" title="A backup of everything as it is now" />
        </Group>
      </Section>
    </>
  );
}

function Fresh({ name, pollMs }: { name: string; pollMs: number }): ReactElement {
  const { call } = useConsoleData();
  const [p, setPreview] = useState<Preview>();
  const [failed, setFailed] = useState("");
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [sending, setSending] = useState(false);
  /** The server said yes: from here on the page never offers the press again, whether or not it can say how far it is. */
  const [started, setStarted] = useState(false);
  const [refusal, setRefusal] = useState("");
  const pressed = useRef(false);
  const load = useCallback(
    () =>
      call("agents.fresh_start.preview" as never, {} as never).then(
        (out) => {
          setPreview(out as Preview);
          setFailed("");
        },
        (e) => setFailed(errorSentence(e)),
      ),
    [call],
  );
  useEffect(() => void load(), [load]);
  const busy = running(p);
  // asked again only while it runs; each answer (or a failed one) sets the next wait
  useEffect(() => {
    if (!busy) return;
    const t = setTimeout(() => void load(), pollMs);
    return () => clearTimeout(t);
  }, [busy, p, failed, load, pollMs]);

  if (!p) return <ReadState error={failed || undefined} retry={() => void load()} />;
  const done = p.last?.doneAt;
  const press = async (): Promise<void> => {
    if (pressed.current) return;
    pressed.current = true;
    setSending(true);
    setRefusal("");
    try {
      await call("agents.fresh_start.run" as never, { space: p.space, confirm: true } as never);
      setStarted(true);
    } catch (e) {
      setRefusal(errorSentence(e));
    }
    // also after a failure: an answer that was lost on the way can still have started it
    await load();
    pressed.current = false;
    setSending(false);
    setOpen(false);
    setTyped("");
  };

  return (
    <View testID="console-start-fresh">
      {busy ? (
        <Section title="Starting fresh">
          <Group>
            <Row
              id="fresh-running"
              title="Starting fresh"
              note={`${count(p.last!.agentsLeft, "agent")} and ${count(p.last!.chatsLeft, "chat")} still to go. You can close this page; it goes on.`}
            />
          </Group>
        </Section>
      ) : done !== undefined ? (
        <Section title="Done">
          <Group>
            <Row id="fresh-done" title={`Started fresh on ${deleteDate(done)}`} note="A backup was kept. Reload Vyre to set up your own new agent." />
          </Group>
        </Section>
      ) : started ? (
        <Note>It has started. Open this page again in a few minutes to see that it is done.</Note>
      ) : null}
      {busy || started || done !== undefined ? null : (
        <>
          <What p={p} />
          <Note>Everybody’s agents and chats go for good. People, roles, sign-ins, files and records stay. A backup is made and checked first.</Note>
          {sending ? (
            <Note>Making a backup and checking it. This can take a few minutes. Keep this page open.</Note>
          ) : (
            <Button
              label="Start fresh…"
              testID="fresh-open"
              danger
              onPress={() => {
                setOpen(!open);
                setTyped("");
                setRefusal("");
              }}
            />
          )}
          {open && !sending ? (
            <InlineConfirm
              question={<>Delete everybody’s agents and chats for good?</>}
              confirmLabel="Start fresh"
              disabled={typed.trim() !== name.trim()}
              why={`Type ${name} exactly`}
              confirmTestID="fresh-confirm"
              cancelTestID="fresh-cancel"
              onConfirm={press}
              onCancel={() => setOpen(false)}
            >
              <TextBox label={`Type ${name} to confirm`} testID="fresh-name" value={typed} onChange={setTyped} />
            </InlineConfirm>
          ) : null}
        </>
      )}
      {refusal ? <Note>{refusal}</Note> : null}
    </View>
  );
}

export function StartFreshPage({ pollMs = 3000 }: { pollMs?: number }): ReactElement {
  const data = useConsoleData();
  const space = useRead<CapMap["spaces.get"]["out"]>("spaces.get");
  if (!space.data) return <ReadState error={space.error} retry={space.refresh} />;
  if (space.data.space.owner !== data.me.id) return <Note>Only the owner can start fresh.</Note>;
  return <Fresh name={space.data.space.name} pollMs={pollMs} />;
}
