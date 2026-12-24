// join/SignIn: for people who already have an account (spec 3.13). The Space is known by now, so this is username and password at that Space, then the second factor when the Space asks for one. Single
// sign-on providers and GitHub (once the Space is named and the account is linked) sit under the primary. No passkey row: passkeys are not in v1.
import { useState } from "react";
import type { Dispatch } from "react";
import {
  Bar,
  Button,
  Caption,
  ErrorLine,
  QuietLine,
  FieldRow,
  Foot,
  Group,
  Links,
  Panel,
  Row,
  Step,
  TextButton,
  Title,
} from "./kit.tsx";
import { ADMIN_CODE_LINE, UNCLAIMED_LINE, adminCode, cleanUsername, signInValid } from "./logic.ts";
import type { Action, FlowState, JoinInvite } from "./logic.ts";

export interface SignInProps {
  invite: Pick<JoinInvite, "space" | "host" | "sso" | "github"> & { fingerprint?: string; unclaimed?: boolean };
  state: FlowState;
  dispatch: Dispatch<Action>;
  busy?: boolean;
  /** Said quietly where the error line would be, while there is no error ("Reconnecting"). */
  status?: string;
  onSubmit?: () => void;
  onSso?: (provider: string) => void;
  onGithub?: () => void;
  onRecoveryCode?: () => void;
  onBack?: () => void;
}

export function SignIn({
  invite,
  state,
  dispatch,
  busy,
  status,
  onSubmit,
  onSso,
  onGithub,
  onRecoveryCode,
  onBack,
}: SignInProps) {
  const totp = state.si === "totp";
  const [showCode, setShowCode] = useState(false);
  // a first sign-in at an address the person typed: the code that tells them it is the right server (Console, Space, Key fingerprint shows the same one)
  const code = totp ? null : adminCode(invite, state);
  const go = (): void => {
    if (onSubmit) onSubmit();
    else dispatch({ t: "next" });
  };
  const label = busy ? "Signing in" : "Sign in";
  const bar = (
    <Bar
      onBack={() => {
        if (!totp && onBack) onBack();
        else dispatch({ t: "back" });
      }}
      cont={<Button testID="next" label={label} busy={!!busy} disabled={!signInValid(state)} onPress={go} />}
    />
  );
  const help =
    onRecoveryCode || code ? (
      <Links>
        {code && !showCode ? (
          <TextButton testID="space-code-show" label="Check this server" onPress={() => setShowCode(true)} />
        ) : null}
        {onRecoveryCode ? (
          <TextButton
            testID={totp ? "recovery-code-link" : "signin-help"}
            label={totp ? "Use a recovery code" : "Forgot password"}
            onPress={onRecoveryCode}
          />
        ) : null}
      </Links>
    ) : undefined;
  const others =
    !totp && (invite.sso.length || invite.github) ? (
      <>
        <Caption>Or continue with</Caption>
        {invite.sso.length ? (
          <Group top={0} testID="sign-in-sso">
            {invite.sso.map((n) => (
              <Row kind="action" key={n} testID={`sso-${n.toLowerCase()}`} label={n} onPress={() => onSso?.(n)} />
            ))}
          </Group>
        ) : null}
        {invite.github ? (
          <Group top={invite.sso.length ? 8 : 0} testID="sign-in-github">
            <Row kind="action" testID="github" label="GitHub" onPress={onGithub} />
          </Group>
        ) : null}
      </>
    ) : null;
  return (
    <Panel
      space={invite.space}
      bar={bar}
      below={
        <>
          {code && showCode ? <Foot testID="space-code" top={4} centre>{`${ADMIN_CODE_LINE} ${code}`}</Foot> : null}
          {help}
          {others}
        </>
      }
    >
      {invite.unclaimed && !totp ? (
        <Step id="unclaimed">
          <Title title={`Nobody owns ${invite.space} yet`} sub="Claim it first" />
          <Foot testID="unclaimed-how" top={8} centre={false}>{UNCLAIMED_LINE}</Foot>
        </Step>
      ) : totp ? (
        <Step id="totp">
          <Title title="Enter the code" />
          <Group>
            <FieldRow
              testID="si-code"
              label="6 digit code"
              value={state.siCode}
              onChange={(v) => dispatch({ t: "set", patch: { siCode: v.replace(/\D/g, "").slice(0, 6), error: "" } })}
              placeholder="000000"
              keyboard="numeric"
              maxLength={6}
              autoComplete="one-time-code"
              onSubmit={go}
              error={!!state.error}
            />
          </Group>
          <ErrorLine testID="join-error">{state.error}</ErrorLine>
        </Step>
      ) : (
        <Step id="sign-in">
          <Title title={`Sign in to ${invite.space}`} sub={showHost(invite) ? invite.host : undefined} />
          <Group>
            <FieldRow
              testID="si-user"
              label="Username"
              value={state.siUser}
              onChange={(v) => dispatch({ t: "set", patch: { siUser: cleanUsername(v), error: "" } })}
              autoComplete="username"
              onSubmit={go}
              disabled={!!busy}
            />
            <FieldRow
              testID="si-password"
              label="Password"
              value={state.siPw}
              onChange={(v) => dispatch({ t: "set", patch: { siPw: v, error: "" } })}
              secure
              visibilityTestID="si-password-visibility"
              autoComplete="current-password"
              onSubmit={go}
              disabled={!!busy}
              error={!!state.error}
            />
          </Group>
          {status && !state.error ? (
            <QuietLine testID="join-status">{status}</QuietLine>
          ) : (
            <ErrorLine testID="join-error">{state.error}</ErrorLine>
          )}
        </Step>
      )}
    </Panel>
  );
}

/** The address under the title helps only when it is a name a person knows; a bare IP address or localhost is noise. */
const showHost = (invite: { space: string; host: string }): boolean =>
  invite.space !== invite.host && !/^(localhost|\[?[0-9a-f:.]+\]?)(:\d+)?$/i.test(invite.host);
