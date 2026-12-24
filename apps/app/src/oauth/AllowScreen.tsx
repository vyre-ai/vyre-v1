// The Allow page: "Claude Code wants to join Northwind", who it acts for, what it can do, and one press. The same frame as every entry screen, because it is one (apps/app/src/join/kit.tsx). It is drawn in Vyre, where the person is
// already signed in, and the press is a capability call with their session (mcp.oauth.allow): no other site can send that, and no frame may hold this page. What the client says about itself is marked as its own words, and the host a
// code would go to is named when it is not this computer. The request is picked by the number the app shows, typed by the person: Vyre never says it.
// After the press the tab that asked collects the sign-in by itself: this screen never holds a code.
import { spaceLabel } from "../shell/spaces/space-label.ts";
import { useEffect, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { Text, View } from "react-native";
import type { CapMap } from "../../../../generated/types.ts";
import {
  Bar,
  Button,
  Caption,
  ErrorLine,
  Field,
  JoinFrame,
  Links,
  Opening,
  Panel,
  Segments,
  Step,
  TextButton,
  Title,
  useJoin,
} from "../join/kit.tsx";

type Request = CapMap["mcp.oauth.request"]["out"]["request"];

export const SELF_DECLARED = "That name is what the app calls itself. Vyre has not checked it.";
export const CAN_DO = "It can do what you can here, and no more.";
export const STOPS = "Sends, posts and payments still wait for your yes.";
export const ONLY_YOU = "Only you can use it.";
export const YOURS = "Allow this only if you just connected this app yourself.";
export const TYPE_IT = "Type the number it shows you.";
export const ONLY_YOURS = "Only type a number from an app you started yourself.";
export const NO_SUCH_NUMBER = "No app is waiting with that number. Check it, or start again from the app you are connecting.";
export const TOO_MANY = "Too many wrong numbers. Try again in ten minutes.";
/** A yes hands the agent this app is connected as to whoever asks now, so it says so first. */
export const replacesLine = (client: string, agent: string): string =>
  `This gives the agent of the ${client} you connected before, ${agent}, to this one. The earlier sign-in stops working.`;

const codeOfError = (e: unknown): string | undefined =>
  (e as { code?: string })?.code ?? (e as { error?: { code?: string } })?.error?.code;
/** The two choices of an owner or admin (owner ruling 3 Nov), and the one line that says what the first means. */
export const SETUP_TITLE = "Act for me";
export const ASK_TITLE = "Ask me first";
export const SETUP_LINE =
  "Act for me, including setup: it can set up sign-in, Connect your company, AI keys, Vault items, invites and Console settings as you, for a day. It may then invite people and share without asking you. It never reads a secret back.";
export const ASK_LINE = "Anything only you can do here waits for your yes in Needs you.";

/** Words a request can end in. Everything that means "start again" reads the same. */
export function endedWords(e: unknown): string {
  const code = codeOfError(e);
  if (code === "permission.role_lacks_permission" || code === "permission.no_grant")
    return "Your role in this Space cannot add agents. Ask an admin.";
  return "This request has ended. Start again from the app you are connecting.";
}

/** A page in a frame is a page someone else can draw over. Nothing is offered there. */
export const framed = (
  g: { top?: unknown; self?: unknown } = globalThis as { top?: unknown; self?: unknown },
): boolean => {
  try {
    return g.top !== undefined && g.top !== g.self;
  } catch {
    return true;
  }
};

function Fact({
  children,
  warn,
  first,
  testID,
}: {
  children: string;
  warn?: boolean;
  first?: boolean;
  testID?: string;
}): ReactElement {
  const { p } = useJoin();
  return (
    <Text
      {...(testID ? { testID } : {})}
      style={{
        fontSize: 13.5,
        lineHeight: 18,
        color: warn ? p.danger : p.ink2,
        paddingVertical: 11,
        paddingHorizontal: 12,
        ...(first ? {} : { borderTopWidth: 1, borderTopColor: p.line }),
      }}
    >
      {children}
    </Text>
  );
}

function Facts({ children }: { children: ReactNode }): ReactElement {
  const { p } = useJoin();
  return (
    <View
      testID="allow-facts"
      style={{ marginTop: 20, width: "100%", borderRadius: 12, backgroundColor: p.field, overflow: "hidden" }}
    >
      {children}
    </View>
  );
}

export interface AllowProps {
  call(cap: string, input: unknown): Promise<unknown>;
  /** Who is signed in here. */
  me: string;
  /** Back to whatever the person was doing. */
  onDone?: () => void;
}

export function AllowScreen({ call, me, onDone }: AllowProps): ReactElement {
  const [code, setCode] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [wrong, setWrong] = useState<string | null>(null);
  const [req, setReq] = useState<Request | null>(null);
  const [ended, setEnded] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [answered, setAnswered] = useState<"allowed" | "declined" | null>(null);
  const [name, setName] = useState("");
  /** An owner or admin starts on "Ask me first": the wider choice is opt-in (rule D1), and it lasts a day. */
  const [mode, setMode] = useState<"setup" | "ask" | null>(null);
  useEffect(() => {
    if (code === null) return undefined;
    let live = true;
    void call("mcp.oauth.request", { code }).then(
      (o) => {
        if (live) {
          const r = (o as CapMap["mcp.oauth.request"]["out"]).request;
          setReq({
            ...r,
            spaceName: spaceLabel(r.spaceName, (globalThis as { location?: { origin?: string } }).location?.origin),
          });
        }
      },
      (e: unknown) => {
        if (!live) return;
        // a number that picks nothing is a slip of the finger as often as not: back to the box, saying why
        const why = codeOfError(e);
        if (why === "validation.not_found" || why === "permission.limit") {
          setWrong(why === "permission.limit" ? TOO_MANY : NO_SUCH_NUMBER);
          setCode(null);
        } else setEnded(endedWords(e));
      },
    );
    return () => {
      live = false;
    };
  }, [call, code]);
  if (framed())
    return (
      <JoinFrame>
        <Panel>
          <Step id="allow-framed">
            <Title title="Open this in Vyre" sub="This page does not work inside another page." />
          </Step>
        </Panel>
      </JoinFrame>
    );
  if (ended)
    return (
      <JoinFrame>
        <Panel
          bar={<Bar cont={<Button label="Close" testID="allow-close" {...(onDone ? { onPress: onDone } : {})} />} />}
        >
          <Step id="allow-ended">
            <Title title="This link ended" sub={ended} />
          </Step>
        </Panel>
      </JoinFrame>
    );
  if (code === null) {
    const digits = typed.replace(/\D/g, "");
    const next = (): void => {
      if (digits.length !== 6) return;
      setWrong(null);
      setCode(digits);
    };
    return (
      <JoinFrame>
        <Panel bar={<Bar cont={<Button label="Continue" testID="allow-continue" quiet={digits.length !== 6} onPress={next} />} />}>
          <Step id="allow-number">
            <Title title="An app wants to connect" sub={TYPE_IT} />
            <View style={{ marginTop: 20, width: "100%" }}>
              <Field label="Number" value={typed} onChange={setTyped} onSubmit={next} testID="allow-number-box" keyboard="numeric" mono autoFocus maxLength={11} />
            </View>
            <Caption>{ONLY_YOURS}</Caption>
            <ErrorLine testID="allow-number-error">{wrong}</ErrorLine>
          </Step>
        </Panel>
      </JoinFrame>
    );
  }
  if (!req) return <Opening title="Opening" testID="allow-loading" />;
  const choice = req.canSetup === true ? (mode ?? "ask") : "ask";
  if (answered === "allowed")
    return (
      <JoinFrame>
        <Panel
          bar={<Bar cont={<Button label="Done" testID="allow-done" {...(onDone ? { onPress: onDone } : {})} />} />}
        >
          <Step id="allow-joined">
            <Title
              title={`${name} joined ${req.spaceName}`}
              sub="Go back to the app you were connecting. You can see what it does on its page."
            />
          </Step>
        </Panel>
      </JoinFrame>
    );
  if (answered === "declined")
    return (
      <JoinFrame>
        <Panel
          bar={<Bar cont={<Button label="Done" testID="allow-done" {...(onDone ? { onPress: onDone } : {})} />} />}
        >
          <Step id="allow-declined">
            <Title title="Not allowed" sub={`${req.clientName} did not join.`} />
          </Step>
        </Panel>
      </JoinFrame>
    );
  const allow = (): void => {
    if (busy) return;
    setBusy(true);
    void call("mcp.oauth.allow", { code, ...(choice === "setup" ? { setup: true } : {}) }).then(
      (o) => {
        setName((o as CapMap["mcp.oauth.allow"]["out"]).name);
        setAnswered("allowed");
      },
      (e: unknown) => {
        setEnded(endedWords(e));
        setBusy(false);
      },
    );
  };
  const decline = (): void => {
    void call("mcp.oauth.decline", { code }).then(
      () => setAnswered("declined"),
      (e: unknown) => setEnded(endedWords(e)),
    );
  };
  const away = req.redirectHost !== undefined;
  return (
    <JoinFrame>
      <Panel
        bar={<Bar cont={<Button label="Allow" testID="allow-allow" quiet={away} busy={busy} onPress={allow} />} />}
        below={
          <Links>
            <TextButton label="Not now" testID="allow-decline" onPress={decline} />
          </Links>
        }
      >
        <Step id="allow">
          <Title title={`${req.clientName} wants to join ${req.spaceName}`} sub={SELF_DECLARED} />
          {req.canSetup === true ? (
            <View style={{ marginTop: 18, width: "100%" }}>
              <Segments
                label="What it may do"
                value={choice}
                onChange={setMode}
                options={[
                  { id: "setup", title: SETUP_TITLE, testID: "allow-mode-setup" },
                  { id: "ask", title: ASK_TITLE, testID: "allow-mode-ask" },
                ]}
              />
            </View>
          ) : null}
          <Facts>
            {away ? (
              <Fact
                warn
                first
              >{`When you allow this, it goes to ${req.redirectHost as string}, not an app on this computer.`}</Fact>
            ) : null}
            <Fact first={!away}>{`Acts for you, ${me}. ${ONLY_YOU}`}</Fact>
            <Fact>{CAN_DO}</Fact>
            {req.canSetup === true ? (
              <Fact testID="allow-mode-line">{choice === "setup" ? SETUP_LINE : ASK_LINE}</Fact>
            ) : null}
            <Fact>{STOPS}</Fact>
            {req.replaces ? <Fact warn testID="allow-replaces">{replacesLine(req.clientName, req.replaces)}</Fact> : null}
            <Fact>{YOURS}</Fact>
          </Facts>
          {busy ? null : <ErrorLine testID="allow-error" />}
        </Step>
      </Panel>
    </JoinFrame>
  );
}
