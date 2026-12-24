// The Connect AI card (owner flowchart step 2). Three subscription tiles and an "API key instead" form with a secure field. The value goes to the Vault through connect-ai.ts and is
// cleared from this component at once; the chat only ever learns that a provider was connected.
import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { CapCall } from "../shell/session/caps.ts";
import { SignInPanel } from "../ai-signin/SignInPanel.tsx";
import { LOCAL_SIGNINS, SIGNIN_BUTTONS, localNote, onMacDevice, takeLocalSignin } from "../ai-signin/flow.ts";
import { API_KEYS, saveApiKey, saveCompanyKey, startSubscription } from "./connect-ai.ts";
import type { SignInFlow } from "./connect-ai.ts";
import { Mark } from "./ProviderLogo.tsx";
import { Row } from "../../../../ui/src/Row/index.tsx";
import { checkKey } from "../ai-signin/key-prefix.ts";
import { CARD } from "./card-style.ts";
import type { AiHome } from "../ai-signin/own-ai.ts";
import { accountLine, afterRemoval } from "./connect-change.ts";
import { refreshPreview } from "./preview.ts";
import type { AccountRow } from "./connect-change.ts";
import { RADIUS } from "../../../../ui/src/tokens/radius.ts";

const PLAN_NOTE = "A Claude or ChatGPT plan is yours alone. To give everyone AI, use an API key.";

export function ConnectAiCard({
  call,
  connected,
  onConnected,
  onDisconnected,
  initialFlow,
  home = "here",
  local = false,
  team = false,
  mac = onMacDevice(),
}: {
  call: CapCall;
  connected?: boolean;
  onConnected(providerId: string): void;
  /** The last connected account was disconnected here: the step is open again. */ onDisconnected?(): void;
  /** Opens with this sign-in showing (screenshots and tests). */ initialFlow?: SignInFlow & { provider: string };
  /** where the person's own key can be kept from here, for the words of a refusal (ai-signin/own-ai.ts) */ home?: AiHome;
  /** A Personal Space: offer the Claude Code or Codex sign-in already on this computer first (owner decision D2). */ local?: boolean;
  /** A Team Space: someone who may set the company key says who a pasted key is for before it is saved. */ team?: boolean;
  /** On a Mac the Claude button says the Keychain will ask once. */ mac?: boolean;
}): ReactElement {
  const attempt = useRef(globalThis.crypto?.randomUUID?.() ?? String(Date.now()));
  const [mode, setMode] = useState<"tiles" | "key">("tiles");
  const [flow, setFlow] = useState<(SignInFlow & { provider: string }) | null>(initialFlow ?? null);
  const [provider, setProvider] = useState(API_KEYS[0]!.key);
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // reopened after an account was connected: who is connected, a way to switch to another, a way to disconnect. `replacing` is the account a new sign-in takes the place of.
  const [accounts, setAccounts] = useState<AccountRow[] | null>(null);
  const [changing, setChanging] = useState(false);
  const [replacing, setReplacing] = useState<AccountRow | null>(null);
  const [note, setNote] = useState("");
  // which sign-ins are on this computer (providers.local_signins: yes or no each): an "on this computer" row shows only for a yes, first and with the primary look; none at all while it is not known (prototype scene personal-3-ai)
  const [present, setPresent] = useState<{ claudeCode: boolean; codex: boolean } | null>(null);
  useEffect(() => {
    if (!local) return undefined;
    let off = false;
    void Promise.resolve(
      (call as unknown as (cap: string, input: unknown) => Promise<unknown>)("providers.local_signins", {}),
    ).then(
      (r) => {
        const o = r as { claudeCode?: unknown; codex?: unknown };
        if (!off) setPresent({ claudeCode: o.claudeCode === true, codex: o.codex === true });
      },
      () => {
        if (!off) setPresent({ claudeCode: false, codex: false });
      },
    );
    return () => {
      off = true;
    };
  }, [call, local]);
  // in a Team Space: may this person set the company key? Until the Space answers, no key is saved, so it never becomes only theirs without asking
  const [mayShare, setMayShare] = useState<boolean | "unknown" | "failed">(team ? "unknown" : false);
  const [asked, setAsked] = useState(0);
  const [who, setWho] = useState<"everyone" | "me" | null>(null);
  useEffect(() => {
    if (!team) {
      setMayShare(false);
      return undefined;
    }
    let off = false;
    setMayShare("unknown");
    void Promise.resolve(call("providers.space_key.get", {})).then(
      (r) => {
        if (!off) setMayShare((r as { mayManage?: boolean }).mayManage === true);
      },
      () => {
        if (!off) setMayShare("failed");
      },
    );
    return () => {
      off = true;
    };
  }, [call, team, asked]);
  const [fresh, setFresh] = useState(0); // bumped when the accounts changed under the list (a switch removed one), so the list reads them again
  useEffect(() => {
    if (!connected) return undefined;
    let off = false;
    void Promise.resolve(call("providers.list", {})).then(
      (r) => {
        if (!off)
          setAccounts(((r as { providers?: AccountRow[] }).providers ?? []).filter((a) => a.scope !== "shared"));
      },
      () => {
        if (!off) setAccounts([]);
      },
    );
    return () => {
      off = true;
    };
  }, [call, connected, changing, fresh]);
  // a new account is in: the one it replaces goes, so nothing is left half-connected; if that removal fails the new one stays and the card says so
  // the account is in, but can the engine run here? A sign-in whose program is missing or whose login needs doing again says so now, with the fix, before the first message fails
  const [held, setHeld] = useState<{ id: string; text: string; old: AccountRow | null } | null>(null);
  const problemOf = async (id: string): Promise<string> => {
    try {
      const mine = ((await call("providers.list", {})) as { providers?: AccountRow[] }).providers ?? [];
      const key = mine.find((x) => x.id === id)?.providerKey ?? "";
      const driver = key === "claude-code" ? "claude_code" : key;
      const eng =
        (
          (await call("engine.providers.list", {})) as {
            providers?: Array<{ driver: string; allowed: boolean; reason?: string }>;
          }
        ).providers ?? [];
      const row = eng.find((r) => r.driver === driver);
      return row && !row.allowed && row.reason ? row.reason : "";
    } catch {
      return "";
    }
  };
  const settle = async (id: string, old: AccountRow | null): Promise<void> => {
    onConnected(id);
    if (old && old.id !== id) {
      try {
        await call("providers.remove", { providerId: old.id });
        setNote(`Switched from ${accountLine(old)}.`);
      } catch (e) {
        setNote(
          `The new account is connected. ${accountLine(old)} could not be removed: ${e instanceof Error && e.message ? e.message : "That did not work."}`,
        );
      }
      setFresh((n) => n + 1);
      refreshPreview();
    }
  };
  const connectedNew = async (id: string): Promise<void> => {
    const old = replacing;
    setReplacing(null);
    setChanging(false);
    setNote("");
    const trouble = await problemOf(id);
    if (trouble !== "") {
      setHeld({ id, text: trouble, old });
      return;
    }
    await settle(id, old);
  };
  const disconnect = (a: AccountRow): void =>
    void run(async () => {
      await call("providers.remove", { providerId: a.id });
      const left = (accounts ?? []).filter((x) => x.id !== a.id);
      setAccounts(left);
      setNote(`Disconnected ${accountLine(a)}.`);
      refreshPreview();
      if (afterRemoval(left) === "reopen") onDisconnected?.();
    });
  const run = async (work: () => Promise<void>): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };
  if (held) {
    return (
      <View testID="ai-problem" style={s.col}>
        <Text accessibilityRole="alert" style={s.warn}>
          {held.text}
        </Text>
        <View style={s.row}>
          <Pressable
            testID="ai-pick-another"
            accessibilityRole="button"
            onPress={() => {
              setHeld(null);
              setChanging(true);
            }}
            style={s.ghost}
          >
            <Text style={s.tileText}>Pick another AI</Text>
          </Pressable>
          <Pressable
            testID="ai-continue-anyway"
            accessibilityRole="button"
            onPress={() => {
              const h = held;
              setHeld(null);
              void settle(h.id, h.old);
            }}
            style={s.ghost}
          >
            <Text style={s.tileText}>Keep it anyway</Text>
          </Pressable>
        </View>
      </View>
    );
  }
  if (connected && !changing) {
    const rows: ReactElement[] = [];
    for (const a of accounts ?? []) {
      rows.push(
        <View key={a.id} testID={`ai-account-${a.id}`} style={s.acct}>
          <Mark k={a.providerKey} size={18} />
          <Text style={s.acctName} numberOfLines={1}>
            {accountLine(a)}
          </Text>
          <Pressable
            testID={`ai-switch-${a.id}`}
            accessibilityRole="button"
            accessibilityLabel={`Switch ${accountLine(a)} to another account`}
            disabled={busy}
            onPress={() => {
              setReplacing(a);
              setChanging(true);
              setNote("");
              setError("");
            }}
            style={s.ghost}
          >
            <Text style={s.tileText}>Switch</Text>
          </Pressable>
          <Pressable
            testID={`ai-remove-${a.id}`}
            accessibilityRole="button"
            accessibilityLabel={`Disconnect ${accountLine(a)}`}
            disabled={busy}
            onPress={() => disconnect(a)}
            style={s.ghost}
          >
            <Text style={s.tileText}>Disconnect</Text>
          </Pressable>
        </View>,
      );
    }
    return (
      <View testID="ai-connected" style={s.col}>
        <Text style={s.ok}>AI account connected.</Text>
        {rows}
        {note ? (
          <Text testID="ai-note" style={s.dim}>
            {note}
          </Text>
        ) : null}
        {error ? (
          <Text testID="ai-error" style={s.err}>
            {error}
          </Text>
        ) : null}
        <Pressable
          testID="ai-change"
          accessibilityRole="link"
          onPress={() => {
            setChanging(true);
            setNote("");
          }}
        >
          <Text style={s.link}>Add or use a different account</Text>
        </Pressable>
      </View>
    );
  }
  if (mode === "key") {
    const mismatch = checkKey(provider, secret, (k) => API_KEYS.find((o) => o.key === k)?.label ?? null);
    const rows: ReactElement[] = [];
    for (const o of API_KEYS) {
      const on = provider === o.key;
      rows.push(
        <Row
          key={o.key}
          id={`ai-provider-${o.key}`}
          title={o.label}
          note={o.help}
          selected={on}
          leading={
            <View style={s.lead}>
              <Mark k={o.key} size={18} letter={o.label} />
            </View>
          }
          onPress={() => setProvider(o.key)}
          domProps={{ role: "radio", "aria-checked": on }}
        />,
      );
    }
    const choices: ReactElement[] = [];
    for (const o of [
      { key: "everyone", label: "Everyone in the company" },
      { key: "me", label: "Only me" },
    ] as const) {
      const on = who === o.key;
      choices.push(
        <Row
          key={o.key}
          id={`ai-who-${o.key}`}
          title={o.label}
          selected={on}
          onPress={() => setWho(o.key)}
          domProps={{ role: "radio", "aria-checked": on }}
        />,
      );
    }
    const unsaid = mayShare === "unknown" || mayShare === "failed" || (mayShare === true && who === null);
    const blocked = busy || secret.trim() === "" || unsaid;
    return (
      <View testID="ai-key-form" style={s.col}>
        <View testID="ai-provider-list" accessibilityRole="radiogroup" style={s.list}>
          {rows}
        </View>
        <TextInput
          testID="ai-key-field"
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          value={secret}
          onChangeText={setSecret}
          placeholder="Paste your API key"
          accessibilityLabel="API key"
          style={s.input}
        />
        {mismatch ? (
          <View testID="ai-key-mismatch" style={s.row}>
            <Text accessibilityRole="alert" style={s.warn}>
              {mismatch.line}
            </Text>
            {mismatch.suggest && API_KEYS.some((o) => o.key === mismatch.suggest) ? (
              <Pressable
                testID="ai-key-switch"
                accessibilityRole="button"
                onPress={() => setProvider(mismatch.suggest!)}
              >
                <Text style={s.link}>{`Use ${API_KEYS.find((o) => o.key === mismatch.suggest)!.label}`}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {mayShare === true ? (
          <View style={s.col}>
            <View
              testID="ai-key-who"
              accessibilityRole="radiogroup"
              accessibilityLabel="Who is this key for"
              style={s.list}
            >
              {choices}
            </View>
            <Text testID="ai-who-billing" style={s.dim}>
              Everyone's use is billed to this key.
            </Text>
            <Text testID="ai-plan-note" style={s.dim}>
              {PLAN_NOTE}
            </Text>
          </View>
        ) : null}
        {mayShare === "failed" ? (
          <View style={s.row}>
            <Text accessibilityRole="alert" style={s.warn}>
              Could not check who this key can be for.
            </Text>
            <Pressable testID="ai-who-retry" accessibilityRole="button" onPress={() => setAsked((n) => n + 1)}>
              <Text style={s.link}>Try again</Text>
            </Pressable>
          </View>
        ) : null}
        <Text testID="ai-key-note" style={s.dim}>
          The key goes straight into your Vault. I never see it.
        </Text>
        {error ? (
          <Text testID="ai-error" style={s.err}>
            {error}
          </Text>
        ) : null}
        <View style={s.row}>
          <Pressable
            testID="ai-key-save"
            accessibilityRole="button"
            disabled={blocked}
            onPress={() =>
              void run(async () => {
                const value = secret;
                setSecret("");
                const id =
                  mayShare === true && who === "everyone"
                    ? await saveCompanyKey(call, provider, value, `${attempt.current}:everyone:${globalThis.crypto.randomUUID()}`)
                    : await saveApiKey(call, provider, value, attempt.current, home);
                void connectedNew(id);
              })
            }
            style={[s.primary, blocked && s.off]}
          >
            <Text style={[s.primaryText, blocked && s.offText]}>{busy ? "Saving" : "Save key"}</Text>
          </Pressable>
          <Pressable
            testID="ai-back"
            accessibilityRole="button"
            onPress={() => {
              setSecret("");
              setWho(null);
              setMode("tiles");
              setError("");
            }}
            style={s.ghost}
          >
            <Text style={s.tileText}>Back</Text>
          </Pressable>
        </View>
      </View>
    );
  }
  return (
    <View testID="ai-tiles" style={s.col}>
      {/* ui-rows-lint: not a list (sign-in choices are tiles, not list rows) */}
      {flow ? (
        <SignInPanel
          call={call as never}
          flow={flow}
          home={home}
          onCancel={() => {
            setFlow(null);
            setError("");
          }}
          onDone={(p) => {
            setFlow(null);
            void connectedNew(p.id);
          }}
        />
      ) : (
        <View style={s.col}>
          {/* ui-rows-lint: not a list (sign-in choices are buttons, not list rows) */}
          {local && present
            ? LOCAL_SIGNINS.filter((o) => (o.key === "claude-code" ? present.claudeCode : present.codex)).map((o) => {
                const note = localNote(o.key, mac);
                return (
                  <View key={`local-${o.key}`} style={s.local}>
                    <Pressable
                      testID={`ai-local-${o.key}`}
                      accessibilityRole="button"
                      accessibilityLabel={o.button}
                      {...(note ? { accessibilityHint: note } : {})}
                      disabled={busy}
                      onPress={() =>
                        void run(async () =>
                          connectedNew(
                            (
                              await takeLocalSignin(
                                call as never,
                                o.key,
                                `${attempt.current}:local:${o.key}:${Date.now()}`,
                                home,
                              )
                            ).id,
                          ),
                        )
                      }
                      style={[s.signin, s.localPrimary, busy && s.busyDim]}
                    >
                      <Mark k={o.key} size={18} letter={o.button} />
                      <Text style={s.localPrimaryText}>{o.button}</Text>
                    </Pressable>
                    {note ? (
                      <Text testID={`ai-local-note-${o.key}`} style={s.dim}>
                        {note}
                      </Text>
                    ) : null}
                  </View>
                );
              })
            : null}
          {/* ui-rows-lint: not a list (sign-in choices are buttons, not list rows) */}
          {SIGNIN_BUTTONS.map((o) => (
            <Pressable
              key={o.key}
              testID={`ai-sub-${o.key}`}
              accessibilityRole="button"
              accessibilityLabel={o.button}
              disabled={busy}
              onPress={() =>
                void run(async () =>
                  setFlow({
                    ...(await startSubscription(call, o.key, `${attempt.current}:${o.key}:${Date.now()}`, home)),
                    provider: o.key,
                  }),
                )
              }
              style={[s.signin, busy && s.busyDim]}
            >
              <Mark k={o.key} size={18} letter={o.label} />
              <Text style={s.tileText}>{o.button}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {mayShare === true ? (
        <Text testID="ai-plan-note" style={s.dim}>
          {PLAN_NOTE}
        </Text>
      ) : null}
      {error ? (
        <Text testID="ai-error" style={s.err}>
          {error}
        </Text>
      ) : null}
      {connected ? (
        <Pressable
          testID="ai-keep"
          accessibilityRole="link"
          onPress={() => {
            setChanging(false);
            setReplacing(null);
            setError("");
          }}
        >
          <Text style={s.link}>Keep what I have</Text>
        </Pressable>
      ) : null}
      <Pressable
        testID="ai-use-key"
        accessibilityRole="link"
        onPress={() => {
          setMode("key");
          setError("");
        }}
      >
        <Text style={s.link}>Use an API key instead</Text>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  col: { gap: 10 },
  local: { gap: 4 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  tile: {
    minHeight: 40,
    paddingHorizontal: 16,
    borderRadius: RADIUS,
    borderWidth: 1,
    borderColor: "var(--line-2)" as string,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "var(--win)" as string,
  },
  signin: {
    minHeight: 44,
    paddingHorizontal: 18,
    borderRadius: RADIUS,
    flexDirection: "row",
    gap: 10,
    borderWidth: 1,
    borderColor: "var(--line-2)" as string,
    alignItems: "center",
    justifyContent: "flex-start",
    backgroundColor: "var(--win)" as string,
  },
  localPrimary: { backgroundColor: "var(--accent)" as string, borderColor: "var(--accent)" as string },
  localPrimaryText: { fontSize: 14, fontWeight: "500", color: "var(--accent-ink)" as string },
  tileOn: { borderColor: "var(--accent)" as string, backgroundColor: "var(--accent-wash)" as string },
  tileText: { fontSize: 14, fontWeight: "500", color: "var(--ink)" as string },
  input: CARD.input,
  dim: { fontSize: 12.5, lineHeight: 18, color: "var(--ink-3)" as string },
  err: CARD.err,
  ok: { fontSize: 14, color: "var(--ok)" as string },
  primary: CARD.primary,
  primaryText: CARD.primaryText,
  off: CARD.off,
  offText: CARD.offText,
  busyDim: { opacity: 0.45 },
  warn: { flexShrink: 1, fontSize: 13, lineHeight: 18, color: "var(--warn)" as string },
  list: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "var(--line)" as string,
    padding: 4,
    backgroundColor: "var(--win)" as string,
  },
  lead: { marginRight: 10 },
  ghost: CARD.ghost,
  acct: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 40 },
  acctName: { flex: 1, fontSize: 14, color: "var(--ink)" as string },
  link: { fontSize: 13, color: "var(--accent)" as string },
});
