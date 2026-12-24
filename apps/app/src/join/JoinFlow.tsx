// join/JoinFlow: the anonymous join place (spec 3.13, ARCH 7.13): the invite landing, the account steps, the setup run, the finish and sign-in for people
// who already have an account. It owns the stage machine, the run timers, the Escape key and the browser helpers; the pages only paint.
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { AcceptInvite } from "./AcceptInvite.tsx";
import { SignIn } from "./SignIn.tsx";
import { Welcome } from "./Welcome.tsx";
import { JoinFrame } from "./kit.tsx";
import {
  RUN_STEPS,
  createSpaceResolutionGate,
  fullName,
  initialState,
  normalizeSpaceAddress,
  reduce,
  refreshJoinInvite,
  resolveSpaceInvite,
  signInValid,
} from "./logic.ts";
import type { Action, ConnectIntent, FlowState, JoinInvite } from "./logic.ts";
import { MANY_TRIES, TOO_MANY, isMiss, signInLine } from "./failure.ts";
import { makeRecoveryCode } from "./recovery-code.ts";

export interface JoinValues {
  username: string;
  displayName: string;
  password: string;
  deviceName: string;
  recoveryCode?: string;
  ai: { choice: "sub" | "key" | "admin" | "none"; key?: string; providerKey?: "openrouter" | "anthropic" | "openai" };
}
export interface JoinFlowProps {
  invite: JoinInvite;
  expired?: boolean;
  initial?: Partial<FlowState>;
  /** told of every change, so the host can keep what was typed through a reload */
  onState?: (s: FlowState) => void;
  isTaken?: (username: string) => boolean;
  /** freeze the setup run where it is (screenshots) */
  hold?: boolean;
  /** members.accept: resolves when the account exists, rejects with an Error whose message is shown on the AI step */
  onJoin?: (v: JoinValues) => Promise<void>;
  /** identity.sign_in: resolves "second_factor_required" or "ok" */
  onSignIn?: (v: { username: string; password: string; code?: string }) => Promise<"ok" | "second_factor_required">;
  /** Resolves a verified Space before its credential form is shown. */
  onResolveSpace?: (address: string) => Promise<JoinInvite>;
  onOpen?: () => void;
  onOpenApp?: () => void;
  onDownload?: () => void;
  onEmail?: (to: string) => void;
  onSso?: (provider: string) => void;
  onGithub?: () => void;
  onRecoveryCode?: () => void;
  onPickPhoto?: () => void;
  onCopyCode?: (code: string) => void;
  onSaveCode?: (code: string) => void;
  newCode?: () => string;
  onBackFromSignIn?: () => void;
  /** rc.17: "I already have a Vyre account", for a person with an account in another Space and no session for it on this device */
  onHaveAccount?: () => void;
  /** What is happening behind the sign-in form, said quietly where the error line would be ("Reconnecting"). An error wins. */
  status?: string;
}

export { makeRecoveryCode };

type Browser = {
  navigator?: { clipboard?: { writeText(t: string): unknown } };
  document?: { createElement(t: string): Record<string, unknown> & { click(): void } };
  URL?: { createObjectURL(b: unknown): string };
  Blob?: new (p: string[], o: { type: string }) => unknown;
};
function copyText(text: string): void {
  const g = globalThis as Browser;
  void g.navigator?.clipboard?.writeText(text);
}
function saveText(name: string, text: string): void {
  const g = globalThis as Browser;
  if (!g.document || !g.URL || !g.Blob) return;
  const a = g.document.createElement("a");
  a.href = g.URL.createObjectURL(new g.Blob([text], { type: "text/plain" }));
  a.download = name;
  a.click();
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const messageOf = (e: unknown): string =>
  e instanceof Error && e.message ? e.message : "Could not finish. Check the connection and try again.";

export function JoinFlow(props: JoinFlowProps) {
  // A different host starts a new credential flow; same-host name discovery preserves it.
  return <JoinFlowForHost key={props.invite.host.trim().toLowerCase()} {...props} />;
}

function JoinFlowForHost(props: JoinFlowProps) {
  const [invite, setInvite] = useState(props.invite);
  const [signingIn, setSigningIn] = useState(false);
  const signInInFlight = useRef(false);
  const misses = useRef(0);
  const spaceRequests = useRef(createSpaceResolutionGate());
  const resolvingSpace = useRef(false);
  const rules = useMemo(() => ({ isTaken: props.isTaken ?? ((): boolean => false) }), [props.isTaken]);
  const [state, dispatch] = useReducer(
    (s: FlowState, a: Action) => reduce(s, a, rules),
    undefined,
    () => initialState(invite, props.initial),
  );

  const tell = props.onState;
  useEffect(() => {
    tell?.(state);
  }, [state, tell]);

  // Discovery can finish while the person types or submits. Refresh only Space metadata;
  // the reducer and in-flight sign-in state keep the entered credentials and current stage.
  useEffect(() => {
    setInvite((current) => refreshJoinInvite(current, props.invite));
  }, [props.invite]);

  useEffect(() => () => spaceRequests.current.dispose(), []);

  // the setup run: four lines, one every 900 ms, then the finish once the account call has answered
  useEffect(() => {
    if (state.stage !== "run" || props.hold) return;
    let off = false;
    let failed = false;
    const total = RUN_STEPS(invite.space).length;
    const values: JoinValues = {
      username: state.user,
      displayName: fullName(state),
      password: state.pw,
      deviceName: state.device,
      ...(state.rec ? { recoveryCode: state.code } : {}),
      ai: { choice: state.ai === "admin" ? "admin" : "none", providerKey: state.aiProvider },
    };
    const joined = props.onJoin
      ? props.onJoin(values).catch((e: unknown) => {
          failed = true;
          if (!off)
            dispatch({
              t: "failed",
              message: messageOf(e),
              ...((e as { step?: FlowState["step"] }).step === undefined
                ? {}
                : { step: (e as { step: FlowState["step"] }).step }),
            });
        })
      : Promise.resolve();
    void (async () => {
      for (let i = 0; i < total - 1; i++) {
        await sleep(900);
        if (off || failed) return;
        dispatch({ t: "run_tick", total });
      }
      await joined;
      if (off || failed) return;
      dispatch({ t: "run_tick", total });
      await sleep(700);
      if (!off) dispatch({ t: "run_done" });
    })();
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the run starts once per entry into the stage
  }, [state.stage]);

  // Escape goes back or closes the sheet
  useEffect(() => {
    const doc = (
      globalThis as {
        document?: {
          addEventListener(t: string, f: (e: { key: string; preventDefault(): void }) => void): void;
          removeEventListener(t: string, f: (e: { key: string; preventDefault(): void }) => void): void;
        };
      }
    ).document;
    if (!doc) return;
    const on = (e: { key: string; preventDefault(): void }): void => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (!state.sheet && state.stage === "signin" && state.si === "pw" && props.onBackFromSignIn)
        props.onBackFromSignIn();
      else dispatch(state.sheet ? { t: "recovery_close" } : { t: "back" });
    };
    doc.addEventListener("keydown", on);
    return () => doc.removeEventListener("keydown", on);
  }, [state.sheet, state.stage, state.si, props.onBackFromSignIn]);

  const signIn = async (): Promise<void> => {
    if (signInInFlight.current || !signInValid(state)) return;
    if (!props.onSignIn) return dispatch({ t: "next" });
    signInInFlight.current = true;
    setSigningIn(true);
    try {
      const r = await props.onSignIn({
        username: state.siUser,
        password: state.siPw,
        ...(state.si === "totp" ? { code: state.siCode } : {}),
      });
      if (r === "second_factor_required" && state.si === "pw") dispatch({ t: "next" });
      else dispatch({ t: "set", patch: { stage: "done", error: "" } });
    } catch (e) {
      misses.current = isMiss(e) ? misses.current + 1 : misses.current;
      dispatch({
        t: "set",
        patch: {
          error: misses.current >= MANY_TRIES ? TOO_MANY : signInLine(e),
          ...(state.si === "pw" ? { siPw: "" } : { siCode: "" }),
        },
      });
    } finally {
      signInInFlight.current = false;
      setSigningIn(false);
    }
  };

  const resolveSpace = async (intent: ConnectIntent): Promise<void> => {
    if (resolvingSpace.current || state.spaceResolving) return;
    if (!normalizeSpaceAddress(state.spaceAddress))
      return dispatch({
        t: "space_failed",
        message: "Enter a valid HTTPS Space address, or a local development address.",
      });
    if (!props.onResolveSpace)
      return dispatch({ t: "space_failed", message: "This Space cannot be verified yet. Try again shortly." });
    const request = spaceRequests.current.begin();
    resolvingSpace.current = true;
    dispatch({ t: "space_resolving", intent });
    try {
      const verified = await resolveSpaceInvite(state.spaceAddress, props.onResolveSpace);
      if (!spaceRequests.current.isCurrent(request)) return;
      setInvite(verified);
      dispatch({ t: "space_resolved" });
    } catch (e) {
      if (!spaceRequests.current.isCurrent(request)) return;
      dispatch({ t: "space_failed", message: messageOf(e) });
    } finally {
      if (spaceRequests.current.isCurrent(request)) resolvingSpace.current = false;
    }
  };

  const changeSpaceAddress = (spaceAddress: string): void => {
    if (resolvingSpace.current || state.spaceResolving) {
      spaceRequests.current.invalidate();
      resolvingSpace.current = false;
    }
    dispatch({ t: "set", patch: { spaceAddress, spaceResolving: false, spaceError: "" } });
  };

  const page =
    state.stage === "connect" ? (
      <Welcome
        address={state.spaceAddress}
        busy={state.spaceResolving}
        error={state.spaceError}
        onAddressChange={changeSpaceAddress}
        onSignIn={() => void resolveSpace("signin")}
        onGetStarted={() => void resolveSpace("onboarding")}
      />
    ) : state.stage === "signin" ? (
      <SignIn
        invite={invite}
        state={state}
        dispatch={dispatch}
        busy={signingIn}
        {...(props.status ? { status: props.status } : {})}
        onSubmit={() => void signIn()}
        {...(props.onSso ? { onSso: props.onSso } : {})}
        {...(props.onGithub ? { onGithub: props.onGithub } : {})}
        {...(props.onRecoveryCode ? { onRecoveryCode: props.onRecoveryCode } : {})}
        {...(props.onBackFromSignIn ? { onBack: props.onBackFromSignIn } : {})}
      />
    ) : (
      <AcceptInvite
        invite={invite}
        state={state}
        dispatch={dispatch}
        rules={rules}
        {...(props.expired === undefined ? {} : { expired: props.expired })}
        {...(props.onOpenApp ? { onOpenApp: props.onOpenApp } : {})}
        {...(props.onDownload ? { onDownload: props.onDownload } : {})}
        {...(props.onPickPhoto ? { onPickPhoto: props.onPickPhoto } : {})}
        onCopyCode={props.onCopyCode ?? copyText}
        onSaveCode={
          props.onSaveCode ??
          ((c) => saveText(`${invite.host}-recovery-code.txt`, `${invite.space} recovery code\n${c}\n`))
        }
        newCode={props.newCode ?? makeRecoveryCode}
        {...(props.onEmail ? { onEmail: props.onEmail } : {})}
        {...(props.onOpen ? { onOpen: props.onOpen } : {})}
        {...(props.onHaveAccount ? { onHaveAccount: props.onHaveAccount } : {})}
      />
    );
  return <JoinFrame>{page}</JoinFrame>;
}
