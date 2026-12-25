// join/RequestAccess: /join/request/<code>. Someone with no account asks to join a Space through its join link. Nothing is created but the request; an owner or admin allows it.
import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { createCapCaller } from "../shell/session/caps.ts";
import { Bar, Button, ErrorLine, FieldRow, Group, JoinFrame, Panel, Step, Title } from "./kit.tsx";
import { Quiet } from "../../../../ui/src/States/Quiet.tsx";

export type RequestCall = (cap: string, input: unknown) => Promise<unknown>;

export function requestCodeOf(pathname: string, hash = ""): string | null {
  const h = new URLSearchParams(hash.slice(1));
  if (/^\/join\/?$/.test(pathname) && h.get("m") === "request") return requestCodeOf(`/join/request/${h.get("c") ?? ""}`);
  return /^\/join\/request\/([A-Za-z0-9]{4}-[A-Za-z0-9]{4})\/?$/.exec(pathname)?.[1]?.toUpperCase() ?? null;
}

/** The page is served by the Space it asks to join, so its own origin is the Space. */
export const requestCall: RequestCall = (cap, input) => createCapCaller({ baseUrl: location.origin, token: () => null })(cap, input);

const flat = (fingerprint: string): string => fingerprint.replace(/\s/g, "").toLowerCase();
const codeOf = (e: unknown): string => (e as { code?: string } | null)?.code ?? "";
const UNREACHABLE = "The server did not answer. Try again.";

type Stage =
  | { is: "loading" }
  | { is: "form"; space: string }
  | { is: "sent"; space: string }
  | { is: "failed"; title: string; line: string; retry?: boolean };

interface Props {
  code: string;
  /** From the link's address, so a different server cannot pose as the Space. */
  fingerprint: string;
  call?: RequestCall;
}

export function RequestAccess(props: Props): ReactElement {
  return (
    <JoinFrame>
      <RequestBody {...props} />
    </JoinFrame>
  );
}

function RequestBody({ code, fingerprint, call = requestCall }: Props): ReactElement {
  const [stage, setStage] = useState<Stage>({ is: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    const fail = (title: string, line: string, retry?: boolean): void =>
      setStage({ is: "failed", title, line, ...(retry ? { retry } : {}) });
    setStage({ is: "loading" });
    call("members.join_link.preview", { code }).then(
      (raw) => {
        if (!live) return;
        const p = raw as { spaceName: string; fingerprint: string };
        if (!fingerprint || flat(p.fingerprint) !== flat(fingerprint))
          fail("This link does not match", "Do not send anything. Ask for the link again.");
        else setStage({ is: "form", space: p.spaceName });
      },
      (e: unknown) => {
        if (!live) return;
        if (codeOf(e) === "auth.invalid_code") fail("This link no longer works", "Ask whoever sent it for a new one.");
        else fail("Could not open the link", UNREACHABLE, true);
      },
    );
    return () => {
      live = false;
    };
  }, [code, fingerprint, call, attempt]);

  const ready = name.trim() !== "" && email.trim() !== "";
  const send = async (space: string): Promise<void> => {
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      const said = note.trim();
      await call("members.join_link.request", {
        code,
        name: name.trim(),
        email: email.trim(),
        ...(said ? { note: said } : {}),
      });
      setStage({ is: "sent", space });
    } catch (e) {
      const why = codeOf(e);
      if (why === "auth.invalid_code")
        setStage({ is: "failed", title: "This link no longer works", line: "Ask whoever sent it for a new one." });
      else setError(why === "validation.bad_input" ? "Check the email address and try again." : UNREACHABLE);
    } finally {
      setBusy(false);
    }
  };

  if (stage.is === "loading")
    return (
      <Panel>
        <Step id="request-loading">
          <Quiet size={40} />
        </Step>
      </Panel>
    );
  if (stage.is === "failed")
    return (
      <Panel
        {...(stage.retry
          ? { bar: <Bar cont={<Button testID="request-retry" label="Try again" onPress={() => setAttempt(attempt + 1)} />} /> }
          : {})}
      >
        <Step id="request-failed">
          <Title title={stage.title} sub={stage.line} />
        </Step>
      </Panel>
    );
  if (stage.is === "sent")
    return (
      <Panel>
        <Step id="request-sent">
          <Title title="Request sent" sub={`If ${stage.space} allows it, they will send you a link to join.`} />
        </Step>
      </Panel>
    );
  return (
    <Panel
      bar={
        <Bar
          cont={
            <Button
              testID="request-send"
              label={busy ? "Sending" : "Ask to join"}
              busy={busy}
              disabled={!ready}
              onPress={() => void send(stage.space)}
            />
          }
        />
      }
    >
      <Step id="request-form">
        <Title title={`Join ${stage.space}`} sub="Say who you are. Someone there allows you in." />
        <Group>
          <FieldRow testID="request-name" label="Name" value={name} onChange={setName} autoComplete="name" />
          <FieldRow testID="request-email" label="Email" value={email} onChange={setEmail} autoComplete="email" />
          <FieldRow testID="request-note" label="Note" value={note} onChange={setNote} placeholder="Optional" />
        </Group>
        {error ? <ErrorLine testID="request-error">{error}</ErrorLine> : null}
      </Step>
    </Panel>
  );
}
