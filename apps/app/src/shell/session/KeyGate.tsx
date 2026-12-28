// The lock screen at launch, and the keeper behind it (owner decision, rc.9). The Mac app does not show the shell until this computer holds the person's key: one entry, name and password, hands the key to the
// daemon and opens everything. After that there is no lock, no timer and no password prompt in the session. The key is kept in this app's memory only (client/src/gateway/key-keeper.ts), so a daemon that
// restarts behind an open app gets it back by itself, before the next turn needs it. Quit and relaunch, or an update, shows this screen once. Nothing is written to disk. Phone and web do not use it: a Space
// that is not on this computer never holds a Mine key here (isLoopbackUrl), so they keep their existing flows. Every state has a way on: a wrong password stays here, a Space that does not answer can be
// retried, a forgotten password goes straight to recovery, and Sign out always leaves.
import { useCallback, useEffect, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { View } from "react-native";
import {
  isLoopbackUrl,
  keyDoor,
  keyStatusOnOwnNode,
  serverKeyState,
} from "../../../../../client/src/gateway/local-key.ts";
import { rehandKey, restoreKey } from "../../../../../client/src/gateway/key-keeper.ts";
import { passPageOpen, primePageOpen } from "./page-open.ts";
import { loadRoutes } from "./caps.ts";
import { UnderKeyGate } from "./page-open-context.ts";
import { currentPathname } from "../../v2/path.ts";
import { OFFLINE_OWN, SESSION_OVER, WRONG_PASSWORD, passwordKeyState, unlockWithPassword } from "./key-unlock.ts";
import { askVaultUnlock, vaultPromptMounted } from "./vault-gate.ts";
export { hasPasswordKey, passwordKeyState, unlockWithPassword } from "./key-unlock.ts";
import {
  Bar,
  Button,
  ErrorLine,
  Field,
  Group,
  JoinFrame,
  Links,
  Opening,
  Panel,
  Step,
  TextButton,
  Title,
  useHoldFirstFrame,
} from "../../join/kit.tsx";
import { whenUsable } from "../../startup/marks.ts";
import { MANY_TRIES, TOO_MANY } from "../../join/failure.ts";

/** The app is mounted but not drawn yet: the first frame stays until the first place is usable. */
function HoldUntilUsable(): null {
  useHoldFirstFrame(whenUsable);
  return null;
}

/** An account with no password key: nothing to unlock here, said plainly, with the way on. */
export function NoPasswordKey({
  onContinue,
  onSignOut,
}: {
  onContinue: () => void;
  onSignOut?: () => void;
}): ReactElement {
  return (
    <JoinFrame>
      <Panel
        below={
          onSignOut ? (
            <Links>
              <TextButton label="Sign out" onPress={onSignOut} testID="lock-signout" />
            </Links>
          ) : undefined
        }
        bar={<Bar cont={<Button label="Continue" onPress={onContinue} testID="lock-continue" />} />}
      >
        <Step id="nokey">
          <Title title="No password here" sub="This account signed in another way" />
        </Step>
      </Panel>
    </JoinFrame>
  );
}

const WAIT_MS = 500;
const WAIT_TRIES = 20;

type GateState = "checking" | "nopassword" | "open";

/**
 * Signed in means unlocked (owner ruling 6 Nov). The person key was opened by the password at sign-in and sealed on this device (client/src/gateway/key-seal.ts); this gate brings it back after a launch and
 * hands it to the node that needs it, with no password, no lock screen and no timer. A session that has no key on this device (signed in before keys were kept here, or the device store was wiped) stays
 * signed in (owner, 10 Nov: every Space is signed in after an update as it was before it): the shell opens and the Vault asks for the password once, where it is first needed. A saved sign-in is never
 * removed for a missing key. While the app runs it hands the key back to a node that restarted.
 */
export function KeyGate({
  baseUrl,
  token,
  onSignOut,
  drawnBefore,
  children,
}: {
  baseUrl: string;
  token: string;
  name?: string;
  onSignOut?: () => void;
  /** kept for callers; there is no unlock sheet any more */ onForgot?: () => void;
  /**
   * This device has drawn this session's first screen before and kept it (session/kept.ts): the shell is drawn at once from that, and the key is looked at and handed over behind it, as it is
   * while the app runs. Nothing is waited for (r41: the look alone was a round trip before anything could be drawn).
   */
  drawnBefore?: boolean;
  children: ReactNode;
}): ReactElement | null {
  const own = isLoopbackUrl(baseUrl);
  // a Space server reached over https holds the key while a signed-in device hands it over, so the app hands it over at launch
  const remote = !own && keyDoor(baseUrl) !== null;
  const [state, setState] = useState<GateState>((own || remote) && drawnBefore !== true ? "checking" : "open");
  // the page's first reads start beside the key check, so both finish in the same round
  useEffect(() => {
    primePageOpen({ baseUrl, token, pathname: currentPathname() });
    if (state === "open") passPageOpen();
  }, [baseUrl, token, state]);
  useEffect(() => {
    if (!own && !remote) return undefined;
    let live = true;
    void (async () => {
      const [restored] = await Promise.all([
        restoreKey(token),
        loadRoutes().then(
          () => undefined,
          () => undefined,
        ),
      ]);
      // a node still starting does not answer yet: ask again for a few seconds, never read silence as "no key"
      for (let i = 0; i < (own ? WAIT_TRIES : 1) && live; i++) {
        const next = await gateState({
          own,
          restored,
          status: () =>
            own
              ? keyStatusOnOwnNode(baseUrl, token)
              : serverKeyState(baseUrl, token).then((k) =>
                  k === null ? ("unreachable" as const) : k.held ? ("held" as const) : ("locked" as const),
                ),
          rehand: () => rehandKey(baseUrl, token),
          passwordKey: () => passwordKeyState(baseUrl, token),
        });
        if (!live) return;
        if (next === "ask") {
          passPageOpen();
          setState("open");
          void askForKey(baseUrl, token, { live: () => live });
          return;
        }
        if (next !== "wait") {
          // the no password notice is not yet past the gate: its writes wait for Continue (or a shell already drawn stays on screen with its own reason)
          if (next === "open") passPageOpen();
          setState((was) => (was === "open" ? was : next));
          return;
        }
        await new Promise<void>((r) => setTimeout(r, WAIT_MS));
      }
      if (live) {
        passPageOpen();
        setState("open"); // it never answered: the shell shows its own offline state; the app is not held behind a blank screen
      }
    })();
    return () => {
      live = false;
    };
  }, [own, remote, baseUrl, token]);
  // while the app is open: a node that lost the key (a restart, a deploy) gets it back from this app, silently
  useEffect(() => {
    if (!(own || remote) || state !== "open") return undefined;
    const timer = setInterval(
      () => {
        void rehandKey(baseUrl, token);
      },
      own ? 3_000 : 30_000,
    );
    return () => clearInterval(timer);
  }, [own, remote, state, baseUrl, token]);
  if (state === "checking") return <Opening testID="lock-checking" />;
  if (state === "nopassword")
    return (
      <NoPasswordKey
        onContinue={() => {
          passPageOpen();
          setState("open");
        }}
        {...(onSignOut ? { onSignOut } : {})}
      />
    );
  return (
    <UnderKeyGate.Provider value={true}>
      <View style={{ flex: 1 }}>
        <HoldUntilUsable />
        <View style={{ flex: 1 }}>{children}</View>
      </View>
    </UnderKeyGate.Provider>
  );
}

/**
 * What one look at the key says: the node holds it (go in), this app can hand it over (go in), the account has no password key to open anything with (say so), or nobody has it and there is none on this
 * device (go in all the same: the Vault asks for the password where it is first needed, and the sign-in is kept). "wait" is a node that did not answer yet.
 */
export async function gateState(d: {
  own: boolean;
  restored: boolean;
  status(): Promise<"held" | "locked" | "unreachable" | "signedout" | "refused">;
  rehand(): Promise<boolean>;
  passwordKey(): Promise<"yes" | "no" | "unknown">;
}): Promise<"open" | "nopassword" | "wait" | "ask"> {
  const st = await d.status();
  // signed out: go on, the shell reads the session and shows signing in
  // refused: this node will never take the key from here, so there is nothing to wait for or to ask
  if (st === "held" || st === "signedout" || st === "refused") return "open";
  if (st === "unreachable") return d.own ? "wait" : "open";
  if (d.restored && (await d.rehand())) return "open";
  const pw = await d.passwordKey();
  if (pw === "no") return "nopassword";
  // a Space server that does not hold the key, from an app that has none to hand over (a reloaded tab after the server restarted): the shell opens and asks for the password at once, so the first turn does not meet a locked key
  return !d.own && pw === "yes" ? "ask" : "open";
}

/** The words of the prompt a Space server shows for a missing key. */
export const ASK_TITLE = "Unlock your sign-ins";

/** Waits for the page's one prompt to be drawn (the shell mounts it), then asks for the password once. Cancel leaves the page open: a turn that needs the key says so and offers Unlock again. */
export async function askForKey(
  baseUrl: string,
  token: string,
  d: {
    mounted?: () => boolean;
    ask?: typeof askVaultUnlock;
    sleep?: (ms: number) => Promise<void>;
    live?: () => boolean;
  } = {},
): Promise<"unlocked" | "cancelled" | "no_prompt"> {
  const mounted = d.mounted ?? vaultPromptMounted;
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let i = 0; i < 40 && !mounted(); i++) {
    if (d.live && !d.live()) return "no_prompt";
    await sleep(250);
  }
  if (!mounted()) return "no_prompt";
  const ok = await (d.ask ?? askVaultUnlock)((password) => unlockWithPassword(baseUrl, token, password), {
    title: ASK_TITLE,
    sub: SHEET_LINE,
  });
  return ok ? "unlocked" : "cancelled";
}

/** The notice in the top bar while the sign-ins are locked (no dismiss: it goes when they are unlocked), and the line of the sheet Unlock opens. */
export const NOTICE_LINE = "Sign-ins locked";
export const SHEET_LINE = "Your password unlocks your sign-ins on this server.";
