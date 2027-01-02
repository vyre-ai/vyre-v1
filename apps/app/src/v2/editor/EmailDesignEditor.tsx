import { askAgentOf, isAssistant, readLastAskAgent, writeLastAskAgent } from "./ask-agent.ts";
/** The dim layer and the box that ask where a test email goes. Fixed on the web, so it sits over the whole editor. */
const ASK_BACK = {
  position: "fixed",
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  zIndex: 50,
  alignItems: "center",
  justifyContent: "center",
  padding: 20,
  backgroundColor: "rgba(0,0,0,0.35)",
} as unknown as ViewStyle;
const ASK_BOX: ViewStyle = {
  width: "100%",
  maxWidth: 360,
  gap: 12,
  padding: 16,
  borderRadius: 14,
  borderWidth: 1,
  borderColor: "var(--line)" as string,
  backgroundColor: "var(--win)" as string,
};
const ASK_SPACE = (): string => (globalThis as { location?: { origin?: string } }).location?.origin ?? "space";
import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Text, View } from "react-native";
import type { ViewStyle } from "react-native";
import { blocksToPlain, compileEmail, EmailBuilder } from "../../../../../ui/src/EmailBuilder/index.tsx";
import type { EmailSnapshot } from "../../../../../ui/src/EmailBuilder/index.tsx";
import type { EmailBlock, EmailMode } from "../../../../../ui/src/EmailBuilder/props.ts";
import { serverBlock, visibleBlock } from "./email-design.ts";
import { useAppsData } from "./data.tsx";
import { actionKey, errorMessage, mutate } from "./mutations.ts";
import { Button, TextBox, s, useOnline, useRead } from "./editor-ui.tsx";
import type { AskAgent } from "../../../../../ui/src/AskButton/types.ts";
import type { CapMap } from "../../../../../generated/types.ts";
interface Step {
  key: string;
  config: Record<string, unknown>;
}
/**
 * The email builder over one design: Apps > an email design, Inbox templates, an Automation email step. `title` and `intro` name it, and `step` carries the design's id and content.
 */
export function EmailDesignEditor({
  step,
  onChange,
  title = "Email design",
  intro = "Email designs save as versions.",
}: {
  step: Step;
  onChange(config: Record<string, unknown>): void;
  title?: string;
  intro?: string;
}): ReactElement {
  const d = useAppsData(),
    online = useOnline();
  const [emailId, setEmailId] = useState<string | null>(
    typeof step.config.emailId === "string" ? step.config.emailId : null,
  );
  const [mode, setMode] = useState<EmailMode>((step.config.designMode as EmailMode | undefined) ?? "plain");
  const [snapshot, setSnapshot] = useState<EmailSnapshot>({
    subject: String(step.config.subject ?? ""),
    previewText: "",
    blocks: (step.config.designBlocks as EmailBlock[] | undefined) ?? [],
    html: String(step.config.html ?? ""),
    plain: String(step.config.text ?? ""),
  });
  const [dirty, setDirty] = useState(false),
    [status, setStatus] = useState("No changes"),
    [error, setError] = useState("");
  const [testTo, setTestTo] = useState("");
  const [testAsk, setTestAsk] = useState<{ resolve(): void; reject(e: unknown): void } | null>(null);
  const library = useRead<CapMap["email_builder.saved_blocks.list"]["out"]>(
    "email_builder.saved_blocks.list",
    {},
    "templates",
  );
  const versions = useRead<CapMap["email_builder.versions"]["out"]>(
    emailId ? "email_builder.versions" : null,
    { emailId },
    "templates",
  );
  const [proposals, setProposals] = useState<Array<{ path: string; before: unknown; after: unknown }>>([]);
  // Ask Vyre: the person's own agents, the one picked, and the Ask in flight (cancelled on the server too, so the agent stops working)
  const agentList = useRead<CapMap["agents.list"]["out"]>("agents.list", {}, "templates");
  const agents: AskAgent[] = (agentList.data?.agents ?? []).map((a) => ({
    id: a.agentId,
    name: a.name,
    ...(a.kind ? { kind: a.kind } : {}),
    ...(a.role ? { role: a.role } : {}),
    ...(isAssistant({ id: a.agentId, kind: a.kind, role: a.role }) ? { assistant: true } : {}),
    ...(a.status ? { status: a.status } : {}),
  }));
  const [agentId, setAgentId] = useState<string | null>(null);
  const chosen = askAgentOf(agents, agentId, readLastAskAgent(ASK_SPACE()));
  const pickAgent = (id: string): void => {
    setAgentId(id);
    writeLastAskAgent(ASK_SPACE(), id);
  };
  const [asking, setAsking] = useState<{ agent: string; emailId: string } | null>(null),
    [askError, setAskError] = useState("");
  const round = useRef(0),
    cancelled = useRef(false);
  const ask = async (instruction: string): Promise<void> => {
    cancelled.current = false;
    setAskError("");
    try {
      await queue.current;
      const id = await save();
      setAsking({ agent: chosen?.name ?? "the agent", emailId: id });
      const out = (await d.call("email_builder.ask_diff", {
        emailId: id,
        instruction,
        ...(chosen ? { agentId: chosen.id } : {}),
      })) as { changes: typeof proposals };
      if (cancelled.current) return;
      round.current++;
      setProposals(out.changes);
      if (out.changes.length === 0) setAskError("The agent had nothing to change.");
    } catch (e) {
      if (!cancelled.current) setAskError(errorMessage(e));
    } finally {
      setAsking(null);
    }
  };
  const cancelAsk = (): void => {
    if (!asking) return;
    cancelled.current = true;
    setAsking(null);
    setAskError("Cancelled. Nothing was changed.");
    void d.call("email_builder.ask_cancel", { emailId: asking.emailId }).catch(() => undefined);
  };
  const suggestSubjects = async (): Promise<void> => {
    try {
      await queue.current;
      const id = await save();
      cancelled.current = false;
      setAskError("");
      setAsking({ agent: chosen?.name ?? "the agent", emailId: id });
      const results = await Promise.all(
        Array.from(
          { length: 5 },
          (_, index) =>
            d.call("email_builder.ask_diff", {
              emailId: id,
              instruction: `Suggest subject alternative ${index + 1} of 5. Use a distinct angle. Change only the subject; preserve the body.`,
              ...(chosen ? { agentId: chosen.id } : {}),
            }) as Promise<{ changes: typeof proposals }>,
        ),
      );
      if (cancelled.current) return;
      round.current++;
      setProposals(results.flatMap((out) => out.changes.filter((change) => change.path === "/subject")));
    } catch (e) {
      if (!cancelled.current) setAskError(errorMessage(e));
    } finally {
      setAsking(null);
    }
  };
  const accept = (diffId: string): boolean => {
    const index = Number(diffId.split(":")[1]);
    const proposal = proposals[index];
    if (!proposal) return false;
    const parts = proposal.path.split("/").slice(1);
    let next = snapshot;
    if (["subject", "html", "plain"].includes(parts[0] ?? "") && typeof proposal.after === "string")
      next = { ...next, [parts[0]!]: proposal.after };
    else if (parts[0] === "mode" && ["blocks", "html", "plain"].includes(String(proposal.after)))
      setMode(proposal.after === "blocks" ? "visual" : (proposal.after as EmailMode));
    else if (parts[0] === "blocks" && /^\d+$/.test(parts[1] ?? "")) {
      const at = Number(parts[1]),
        blocks = [...snapshot.blocks];
      if (parts.length === 2) {
        if (proposal.after === null) blocks.splice(at, 1);
        else
          blocks[at] = visibleBlock(
            proposal.after as Parameters<typeof visibleBlock>[0],
            blocks[at]?.id ?? `accepted-${index}`,
          );
      } else if (
        parts[2] === "props" &&
        parts.length === 4 &&
        !["__proto__", "constructor", "prototype"].includes(parts[3]!)
      ) {
        const current = blocks[at];
        if (!current) return false;
        const server = serverBlock(current);
        blocks[at] = visibleBlock({ ...server, props: { ...server.props, [parts[3]!]: proposal.after } }, current.id);
      } else {
        setError("This suggestion needs another edit before it can be applied.");
        return false;
      }
      next = { ...next, blocks };
    } else {
      setError("This suggestion changes a setting outside the email content.");
      return false;
    }
    editRevision.current++;
    setSnapshot(next);
    setDirty(true);
    return true;
  };
  const queue = useRef(Promise.resolve());
  const idRef = useRef(emailId);
  const editRevision = useRef(0);
  const renderedRevision = editRevision.current;
  const onSaved = useRef(onChange);
  onSaved.current = onChange;
  const save = async (): Promise<string> => {
    if (!online) throw new Error("Reconnect before saving or sending a test.");
    setStatus("Saving…");
    let id = idRef.current;
    if (!id) {
      const out = await mutate(
        d,
        "email_builder.create",
        { name: snapshot.subject || title, mode: mode === "visual" ? "blocks" : mode },
        `email-design:${step.key}`,
      );
      id = out.email.emailId;
      idRef.current = id;
      setEmailId(id);
    }
    if (typeof id !== "string" || !id) throw new Error("The email service did not create a design.");
    const email = {
      emailId: id,
      name: snapshot.subject || title,
      mode: mode === "visual" ? "blocks" : mode,
      subject: snapshot.subject,
      plain: snapshot.plain,
      html: snapshot.html,
      blocks: snapshot.blocks.map(serverBlock),
    };
    const saved = await mutate(d, "email_builder.save", { emailId: id, email }, actionKey());
    const html =
      mode === "visual" ? compileEmail(snapshot.blocks, { mode: "send" }) : mode === "html" ? snapshot.html : "";
    const text = mode === "visual" ? blocksToPlain(snapshot.blocks) : snapshot.plain;
    onSaved.current({
      emailId: id,
      subject: snapshot.subject,
      text,
      html,
      designMode: mode,
      designBlocks: snapshot.blocks,
    });
    setStatus(`Saved v${saved.version}`);
    if (editRevision.current === renderedRevision) setDirty(false);
    setError("");
    versions.refresh();
    return id;
  };
  useEffect(() => {
    if (!dirty || !online) return;
    const timer = setTimeout(() => {
      queue.current = queue.current
        .catch(() => undefined)
        .then(async () => {
          try {
            await save();
          } catch (e) {
            setStatus("Not saved");
            setError(errorMessage(e));
          }
        });
    }, 800);
    return () => clearTimeout(timer);
  }, [snapshot, mode, dirty, online]);
  const deliverTest = async (): Promise<void> => {
    await queue.current;
    const id = await save();
    const out = await mutate(d, "email_builder.send_test", { emailId: id, to: testTo.trim() }, actionKey());
    if (out.sent !== true) throw new Error("The provider did not confirm the test email.");
  };
  /** Test send asks for the address first, in a small box over the editor; the button waits for the answer. */
  const sendTest = (): Promise<void> =>
    new Promise((resolve, reject) => setTestAsk({ resolve, reject }));
  const answer = (send: boolean): void => {
    const waiting = testAsk;
    setTestAsk(null);
    if (!waiting) return;
    if (send) void deliverTest().then(waiting.resolve, waiting.reject);
    else waiting.reject(new Error("Not sent."));
  };
  return (
    <View style={{ gap: 12 }}>
      <Text style={s.text}>{intro}</Text>
      {testAsk ? (
        <View style={ASK_BACK}>
          <View style={ASK_BOX} role="dialog" aria-label="Send a test email">
            <TextBox label="Send a test to" value={testTo} onChange={setTestTo} />
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
              <Button title="Cancel" onPress={() => answer(false)} />
              <Button title="Send" primary disabled={!testTo.trim()} onPress={() => answer(true)} testID="em-test-go" />
            </View>
          </View>
        </View>
      ) : null}
      <View style={{ minHeight: 620 }}>
        <EmailBuilder
          id={emailId ?? step.key}
          title={title}
          subject={snapshot.subject}
          plain={snapshot.plain}
          html={snapshot.html}
          blocks={snapshot.blocks}
          mode={mode}
          saveState={online ? (dirty ? "Unsaved changes" : status) : "Offline: not saved"}
          savedBlocks={(library.data?.blocks ?? []).map((block) => ({
            id: block.blockId,
            name: block.name,
            block: visibleBlock(block.block, block.blockId),
            shared: block.shared,
          }))}
          savedVersions={versions.data?.versions}
          onRestoreSavedVersion={async (version) => {
            if (!emailId) throw new Error("Save the design first.");
            const out = await mutate(d, "email_builder.restore_version", { emailId, version }, actionKey());
            const doc = out.email as CapMap["email_builder.get"]["out"]["email"];
            editRevision.current++;
            setMode(doc.mode === "blocks" ? "visual" : doc.mode);
            setSnapshot({
              subject: doc.subject ?? "",
              previewText: "",
              html: doc.html ?? "",
              plain: doc.plain ?? "",
              blocks: (doc.blocks ?? []).map((block, index) => visibleBlock(block, `restore-${version}-${index}`)),
            });
            setDirty(true);
            setStatus("Restored saved version");
            versions.refresh();
          }}
          onMode={(m) => {
            editRevision.current++;
            setMode(m);
            setDirty(true);
          }}
          onChange={(next) => {
            editRevision.current++;
            setSnapshot(next);
            setDirty(true);
          }}
          onTestSend={sendTest}
          onAsk={(instruction) => void ask(instruction)}
          onSuggest={() => void suggestSubjects()}
          ask={{
            place: "email",
            context: { kind: "email", id: emailId ?? step.key, title, access: "edit" },
            agents,
            ...(chosen ? { suggested: chosen.id } : {}),
            onPick: (agent) => pickAgent(agent.id),
            onAsk: (agent) => pickAgent(agent.id),
          }}
          {...(chosen ? { askAgent: chosen.name } : {})}
          {...(asking ? { asking: { agent: asking.agent, onCancel: cancelAsk } } : {})}
          askError={askError}
          diffs={proposals.map((p, index) => ({
            id: `${round.current}:${index}`,
            summary: `${p.path.replace(/^\//, "").replaceAll("/", " ")}: ${String(p.after ?? "Remove").slice(0, 180)}`,
          }))}
          onAcceptDiff={(id) => accept(id)}
          onSaveBlock={async (name, block) => {
            await mutate(d, "email_builder.saved_blocks.save", { name, block: serverBlock(block) }, actionKey());
            library.refresh();
          }}
        />
      </View>
      {error ? (
        <Text accessibilityRole="alert" style={s.text}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}
