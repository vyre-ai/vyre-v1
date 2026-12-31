// The rest of You: Sign-in and devices (with your Spaces), Appearance (skin and the keyboard list) and This computer.
import { addressWords } from "../../../../../lib/address-words.ts";
import { KEYBOARD_MAP, formatCombo } from "../../shell/keyboard/map.ts";
import { useContext, useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { skins, system } from "../../../../../ui/src/tokens/skins.ts";
import { RegistrySections } from "./blocks.tsx";
import { ApprovalsSection } from "./Approvals.tsx";
import { AddPhone } from "./AddPhone.tsx";
import { ConnectTerminal } from "./ConnectTerminal.tsx";
import type { CapMap } from "../../../../../generated/types.ts";
import { DEVICES, useScreenQuery, useSettingsData } from "./data.tsx";
import type { SettingsData, SpaceSecurity, SpaceTile } from "./data.tsx";
import type { SettingRow } from "./model.ts";
import { useChange } from "./rows.tsx";
import { useSaved } from "./saved.tsx";
import { Glyph, GoToPage, Mark, Section, SettingsRow, SmallButton, Value, pointer, webOnly } from "./ui.tsx";
import type { PageProps } from "./pages-a.tsx";
import { InlineConfirm } from "../../../../../ui/src/InlineConfirm/index.tsx";

const rowOf = (rows: readonly SettingRow[], key: string): SettingRow | undefined => rows.find((r) => r.key === key);

// ---------------------------------------------------------------- Sign-in and devices

type DevicesOut = CapMap["devices.mine"]["out"];
const CLASS_ICON: Record<string, string> = {
  desktop: "laptop",
  phone: "phone",
  web: "globe",
  extension: "grid",
  daemon: "chip",
};

export function whenLabel(at: number | undefined, now: number): string {
  if (at === undefined) return "never";
  const min = Math.max(0, Math.round((now - at) / 60_000));
  if (min < 2) return "just now";
  if (min < 60) return `${min} minutes ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} ${h === 1 ? "hour" : "hours"} ago`;
  const d = Math.round(h / 24);
  return `${d} ${d === 1 ? "day" : "days"} ago`;
}

/** The server's address as a phone would open it: the open Space's own, else where this page itself came from. */
function serverAddress(data: SettingsData): string {
  const own = data.spaces.find((sp) => sp.current)?.addr ?? "";
  if (/^https?:\/\//.test(own)) return own;
  if (own) return `https://${own}`;
  return (globalThis as { location?: { origin?: string } }).location?.origin ?? "";
}

export function SignInPage(): ReactElement {
  const data = useSettingsData();
  const saved = useSaved();
  const q = useScreenQuery<DevicesOut>(DEVICES, "mine", {});
  const [adding, setAdding] = useState(false);
  const [terminal, setTerminal] = useState(false);
  const [sure, setSure] = useState<string | null>(null);
  const now = data.clock().now;
  const fail = (e: unknown): void => saved.failed(e instanceof Error ? e.message : "That did not work.");
  const list: ReactElement[] = [];
  let others = 0;
  if (q.status === "ready") {
    const devices = q.data.devices
      .filter((d) => d.revokedAt === undefined)
      .sort((a, b) => (b.current ? 1 : 0) - (a.current ? 1 : 0));
    devices.forEach((d, i) => {
      if (!d.current) others++;
      const confirming = sure === d.id;
      list.push(
        <SettingsRow
          key={d.id}
          id={`device.${d.id}`}
          label={d.name}
          first={false}
          lead={<Glyph name={CLASS_ICON[d.class] ?? "laptop"} size={16} />}
          sub={`${d.current ? "This device" : `Last seen ${whenLabel(d.lastSeenAt, now)}`}${d.location ? `, ${d.location}` : ""}`}
          control={
            d.current ? (
              <Value text="This device" />
            ) : confirming ? (
              <>
                <SmallButton label="Cancel" onPress={() => setSure(null)} />
                <SmallButton
                  label="Sign it out"
                  danger
                  testID={`revoke-yes-${d.id}`}
                  onPress={() =>
                    void data
                      .call("devices.revoke", { deviceId: d.id })
                      .then(() => {
                        setSure(null);
                        saved.saved("Signed out");
                      })
                      .catch(fail)
                  }
                />
              </>
            ) : (
              <SmallButton label="Sign out" testID={`revoke-${d.id}`} onPress={() => setSure(d.id)} />
            )
          }
        />,
      );
    });
  }
  const sec = data.security;
  const cards: ReactElement[] = [];
  if (sec)
    for (const sp of data.spaces) {
      const info = sec.spaces[sp.id];
      if (info) cards.push(<SpaceSecurityCard key={sp.id} space={sp} info={info} />);
    }
  return (
    <>
      {sec ? (
        <AccountCard sec={sec} />
      ) : (
        <Section title="Sign-in">
          <SettingsRow
            id="signin.password"
            label="Password"
            first
            control={
              <SmallButton
                label="Change..."
                testID="pw-change"
                onPress={() => data.nav.manageSecurity?.("password", data.space.id)}
              />
            }
          />
          <SettingsRow
            id="signin.recovery"
            label="Recovery code"
            sub="Make a new code; the old one stops working"
            control={
              <SmallButton
                label="Make a new code..."
                testID="recovery-new"
                onPress={() => data.nav.manageSecurity?.("recovery", data.space.id)}
              />
            }
          />
          <SettingsRow
            id="signin.authenticator"
            label="Authenticator app"
            sub="Set up or remove a second factor for this Space"
            control={
              <>
                <SmallButton
                  label="Set up"
                  testID="totp-setup"
                  onPress={() => data.nav.manageSecurity?.("totp-on", data.space.id)}
                />
                <SmallButton
                  label="Remove"
                  testID="totp-remove"
                  onPress={() => data.nav.manageSecurity?.("totp-off", data.space.id)}
                />
              </>
            }
          />
        </Section>
      )}
      {cards}
      <Section title="Devices and computers">
        <SettingsRow
          id="signin.iphone"
          label="Add your iPhone"
          first
          lead={<Glyph name="phone" size={16} />}
          sub="Scan a code with your phone"
          control={<SmallButton label="Add..." testID="add-iphone" onPress={() => setAdding(true)} />}
        />
        {adding ? (
          <AddPhone
            call={data.call}
            address={serverAddress(data)}
            now={() => data.clock().now}
            onClose={() => setAdding(false)}
          />
        ) : null}
        <SettingsRow
          id="signin.terminal"
          label="Connect a terminal"
          lead={<Glyph name="terminal" size={16} />}
          sub="Use Vyre from a command line on your computer"
          control={<SmallButton label="Connect..." testID="connect-terminal" onPress={() => setTerminal(true)} />}
        />
        {terminal ? (
          <ConnectTerminal call={data.call} clock={data.clock} address={serverAddress(data)} onClose={() => setTerminal(false)} />
        ) : null}
        {list}
        {others > 0 ? (
          <SettingsRow
            id="revoke-others"
            label="Sign out of every other device"
            danger
            onPress={() =>
              void data
                .call("devices.revoke_others", {})
                .then(() => saved.saved("Signed out of the others"))
                .catch(fail)
            }
            control={<Glyph name="chevR" size={13} />}
          />
        ) : null}
      </Section>
      <ApprovalsSection />
      <YourSpaces />
    </>
  );
}

function AccountCard({ sec }: { sec: NonNullable<SettingsData["security"]> }): ReactElement {
  const goTo = useContext(GoToPage);
  const data = useSettingsData();
  const gh = sec.account.github;
  const first = data.spaces.find((sp) => sp.current)?.id ?? data.space.id;
  return (
    <Section title="Sign-in" testID="signin-account">
      <SettingsRow
        id="signin.password"
        label="Password"
        first
        lead={<Glyph name="key" size={16} />}
        sub={`Changed ${sec.account.passwordChanged}`}
        control={
          <SmallButton
            label="Change..."
            testID="pw-change"
            onPress={() => data.nav.manageSecurity?.("password", first)}
          />
        }
      />
      <SettingsRow
        id="signin.recovery"
        label="Recovery code"
        lead={<Glyph name="key" size={16} />}
        sub="Make a new code; the old one stops working"
        control={
          <SmallButton
            label="Make a new code..."
            testID="recovery-new"
            onPress={() => data.nav.manageSecurity?.("recovery", first)}
          />
        }
      />
      {/* ui-rows-lint: not a list (each line is a SettingsRow, which draws a ui/Row itself) */}
      {(sec.account.carried ?? []).slice(0, 3).map((c, i) => (
        <SettingsRow
          key={`carried-${i}`}
          id={`signin.carried.${i}`}
          label={`Signed in from ${c.host}`}
          lead={<Glyph name="key" size={16} />}
          sub={`To bring your account to another Space, ${c.day}`}
        />
      ))}
      {data.spaces.length > 1 ? (
        <SettingsRow
          id="signin.link"
          label="Use one account everywhere"
          lead={<Glyph name="key" size={16} />}
          sub="Two Vyre accounts? Keep one; your work stays where it is"
          control={
            <SmallButton
              label="Choose..."
              testID="link-open"
              onPress={() => data.nav.manageSecurity?.("link", first)}
            />
          }
        />
      ) : null}
      <SettingsRow
        id="signin.github"
        label="GitHub"
        lead={<Glyph name="github" size={16} />}
        sub={gh ? `Connected as @${gh}. Manage it in Settings, GitHub` : "Connect it in Settings, GitHub"}
        control={<SmallButton label="Open GitHub" testID="gh-open" onPress={() => goTo("github")} />}
      />
    </Section>
  );
}

/** One Space's own sign-in: authenticator app, passkeys, the second factor its admins require, single sign-on and how many devices are in it. */
function SpaceSecurityCard({ space, info }: { space: SpaceTile; info: SpaceSecurity }): ReactElement {
  const data = useSettingsData();
  const team = space.kind === "team";
  return (
    <View style={s2.card} testID={`security-${space.id}`}>
      <View style={s2.head}>
        <Text accessibilityRole="header" style={s2.title}>
          {space.name}
        </Text>
        {space.current ? (
          <Text style={s2.open}>Open now</Text>
        ) : (
          <SmallButton label="Open" testID={`open-${space.id}`} onPress={() => data.nav.openSpace(space.id)} />
        )}
      </View>
      <View style={a.cardBox}>
        <SettingsRow
          id={`signin.totp.${space.id}`}
          label="Authenticator app"
          first
          sub={info.totp ? "One-time codes on your phone" : "Not set up"}
          control={
            <SmallButton
              label={info.totp ? "Remove" : "Set up"}
              testID={space.current ? (info.totp ? "totp-remove" : "totp-setup") : `totp-${space.id}`}
              onPress={() => data.nav.manageSecurity?.(info.totp ? "totp-off" : "totp-on", space.id)}
            />
          }
        />
        <SettingsRow
          id={`signin.passkey.${space.id}`}
          label="Passkeys"
          sub={info.passkeys.length > 0 ? info.passkeys.join(", ") : "None yet"}
          control={
            <SmallButton
              label="Add a passkey"
              testID={`passkey-${space.id}`}
              onPress={() => data.nav.manageSecurity?.("passkey", space.id)}
            />
          }
        />
        {team ? (
          <SettingsRow
            id={`signin.floor.${space.id}`}
            label="Second factor required"
            sub={`Set by ${info.floorBy}`}
            control={<Value text={info.floor} />}
          />
        ) : null}
        {team ? (
          <SettingsRow
            id={`signin.sso.${space.id}`}
            label="Single sign-on"
            sub={info.sso ? `Your admin signs you in with ${info.sso}` : "This Space uses its own password"}
            control={<Value text={info.sso ? "On" : "Off"} />}
          />
        ) : null}
        <SettingsRow
          id={`signin.devs.${space.id}`}
          label="Devices"
          sub={
            team ? `Signed in on ${info.devices} ${info.devices === 1 ? "device" : "devices"}` : "This computer only"
          }
          control={<Value text={String(info.devices)} />}
        />
      </View>
    </View>
  );
}

const s2 = StyleSheet.create({
  card: { marginTop: 26 },
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
    paddingHorizontal: 2,
    minHeight: 28,
  },
  title: { fontSize: 12.5, fontWeight: "600", color: "var(--ink-2)" as string },
  open: { fontSize: 12.5, color: "var(--ink-3)" as string },
});

// ---------------------------------------------------------------- Appearance (see Appearance.tsx)

export function Shortcuts({ found }: { found: boolean }): ReactElement {
  const mac = /Mac|iPhone|iPad/.test(
    (globalThis as { navigator?: { platform?: string } }).navigator?.platform ?? "Mac",
  );
  const items: ReactElement[] = [];
  KEYBOARD_MAP.forEach((sc, i) => {
    const keys = formatCombo(sc.combo, mac ? "mac" : "other");
    items.push(
      <SettingsRow
        key={sc.id}
        id={i === 0 ? "shortcuts" : `shortcut.${sc.id}`}
        label={sc.title}
        first={i === 0}
        found={found && i === 0}
        control={<Value text={sc.digits ? `${keys} to ${sc.digits[1]}` : keys} testID={`keys-${sc.id}`} />}
      />,
    );
  });
  return (
    <Section title="Keyboard shortcuts" testID="shortcuts">
      {items}
    </Section>
  );
}

// ---------------------------------------------------------------- This computer and your Spaces

export { ThisDevicePage as ComputerPage } from "./ThisDevice.tsx";

function YourSpaces(): ReactElement {
  const data = useSettingsData();
  const saved = useSaved();
  const [sure, setSure] = useState<string | null>(null);
  const list: ReactElement[] = [];
  data.spaces.forEach((sp, i) => {
    const leaving = sure === sp.id;
    list.push(
      <SettingsRow
        key={sp.id}
        id={i === 0 ? "signin.spaces" : `space.${sp.id}`}
        label={sp.name}
        first={i === 0}
        lead={<Mark name={sp.name} size={26} />}
        sub={[
          addressWords(sp.addr, { fallback: "" }),
          sp.kind === "personal" ? "" : sp.role,
          sp.needsYou > 0 ? `${sp.needsYou} waiting on you` : "",
        ]
          .filter(Boolean)
          .join(", ")}
        control={
          leaving ? (
            <InlineConfirm
              compact
              question={`Leave ${sp.name}?`}
              confirmLabel="Leave"
              confirmTestID={`leave-yes-${sp.id}`}
              onConfirm={() =>
                data
                  .call("spaces.leave", { confirm: true })
                  .then(() => {
                    setSure(null);
                    saved.saved(`You left ${sp.name}`);
                  })
                  .catch((e: unknown) => saved.failed(e instanceof Error ? e.message : "That did not work."))
              }
              onCancel={() => setSure(null)}
            >
              <Text testID="leave-hand-over" style={{ fontSize: 12, color: "var(--ink-3)" as string }}>
                Hand over the agents others need first.
              </Text>
            </InlineConfirm>
          ) : (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              {sp.current ? (
                <Value text="Open now" />
              ) : (
                <SmallButton label="Open" testID={`open-${sp.id}`} onPress={() => data.nav.openSpace(sp.id)} />
              )}
              {sp.kind === "team" && sp.current ? (
                sp.role.toLowerCase() === "owner" ? (
                  <Text testID={`leave-blocked-${sp.id}`} style={{ fontSize: 12, color: "var(--ink-3)" as string }}>
                    Transfer ownership first
                  </Text>
                ) : (
                  <SmallButton label="Leave" testID={`leave-${sp.id}`} onPress={() => setSure(sp.id)} />
                )
              ) : null}
            </View>
          )
        }
      />,
    );
  });
  return (
    <>
      <Section
        title="Your Spaces"
        {...(sure
          ? {
              note: "Leaving removes this Space from this computer. Your private items there are lost unless you kept a recovery code.",
            }
          : {})}
      >
        {list}
      </Section>
    </>
  );
}

const a = StyleSheet.create({
  group: {
    fontSize: 12.5,
    fontWeight: "600",
    color: "var(--ink-2)" as string,
    marginTop: 20,
    marginBottom: 8,
    paddingHorizontal: 2,
  },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  tile: {
    width: "31.5%" as unknown as number,
    minWidth: 180,
    flexGrow: 1,
    height: 54,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 10,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: "var(--line)" as string,
    backgroundColor: "var(--raised)" as string,
  },
  cardBox: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "var(--line)" as string,
    backgroundColor: "var(--raised)" as string,
    overflow: "hidden",
  },
  tileOn: { borderColor: "var(--accent)" as string, borderWidth: 2 },
  swatch: { width: 34, height: 34, borderRadius: 9, borderWidth: 1, overflow: "hidden" },
  swSide: { position: "absolute", left: 0, top: 0, bottom: 0, width: 11 },
  swDot: { position: "absolute", right: 6, bottom: 6, width: 8, height: 8, borderRadius: 4 },
  tileName: { fontSize: 13.5, color: "var(--ink)" as string },
  tileNote: { fontSize: 12, color: "var(--ink-3)" as string },
  foundBlock: { backgroundColor: "var(--accent-wash)" as string, borderRadius: 12 },
  heading: {
    fontSize: 12.5,
    fontWeight: "600",
    color: "var(--ink-2)" as string,
    marginTop: 26,
    marginBottom: 8,
    paddingHorizontal: 2,
  },
  foot: { fontSize: 12, color: "var(--ink-3)" as string, marginTop: 14, paddingHorizontal: 2 },
  pvStage: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "var(--line)" as string,
    backgroundColor: "var(--sunk)" as string,
    paddingVertical: 20,
    alignItems: "center",
  },
  pvWin: {
    width: "78%" as unknown as number,
    maxWidth: 400,
    height: 150,
    flexDirection: "row",
    borderRadius: 10,
    borderWidth: 1,
    overflow: "hidden",
  },
  pvSide: { width: "28%" as unknown as number, padding: 8, gap: 2 },
  pvSpace: { flexDirection: "row", alignItems: "center", gap: 5, marginBottom: 6 },
  pvDot: { width: 9, height: 9, borderRadius: 3 },
  pvSpaceText: { fontSize: 9.5, fontWeight: "600", flexShrink: 1 },
  pvItem: { paddingHorizontal: 6, paddingVertical: 3, borderRadius: 4 },
  pvItemText: { fontSize: 9 },
  pvMain: { flex: 1, padding: 10 },
  pvTitle: { fontSize: 10, fontWeight: "600", marginBottom: 8 },
  pvMsg: { paddingHorizontal: 8, paddingVertical: 5, borderRadius: 8 },
  pvMsgText: { fontSize: 9 },
  pvBar: { position: "absolute", left: 10, right: 10, bottom: 10, flexDirection: "row", alignItems: "center", gap: 6 },
  pvField: { flex: 1, height: 18, borderRadius: 5, borderWidth: 1 },
  pvSend: { height: 18, paddingHorizontal: 8, borderRadius: 5, alignItems: "center", justifyContent: "center" },
  pvSendText: { fontSize: 8.5, color: "#fff", fontWeight: "600" },
});
