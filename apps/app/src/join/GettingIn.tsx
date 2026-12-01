// Getting in (rc.41): the three screens that keep every way into a Space from ending on a dead line. Your Spaces lists the Spaces this device has used, one press each. NotAnswering is the
// one failure screen for a Space that could not be reached: what happened, in the Space's name, with the fix as a button. InBrowser is a Space on Vyre's relay that the desktop app opened in
// the browser for the person. Prototype: vyre-install.html, States, "Getting in".
import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { View } from "react-native";
import { Bar, Button, Door, Fixes, JoinFrame, Panel, QuietLine, SpaceFace, Step, Title } from "./kit.tsx";
import { NOT_ANSWERING_SUB, RECONNECTING, notAnswering } from "./failure.ts";
import { spaceHost } from "../shell/spaces/space-label.ts";
import type { SpaceRow } from "../shell/session/known-spaces.ts";

/** What a row says under the Space's name: whose account, where it runs, or what pressing it does. */
export function rowHint(row: SpaceRow): string {
  if (row.state === "browser") return "In your browser";
  if (row.state === "out") return "Sign in";
  if (row.kind === "personal") return "On this computer";
  return row.person ?? row.username ?? spaceHost(row.address);
}

export function YourSpaces({
  rows,
  reconnecting,
  onOpen,
  onAdd,
  onBack,
}: {
  rows: readonly SpaceRow[];
  /** The address of the row being reached again, quietly, after its first try got no answer. */ reconnecting?:
    | string
    | null;
  onOpen(row: SpaceRow): void;
  onAdd(): void;
  /** Given when a Space is open underneath (the list was opened from its failed screen): Back returns to it as it was. */
  onBack?: (() => void) | undefined;
}): ReactElement {
  const sel = useRef(-1);
  useEffect(() => {
    const doc = (globalThis as { document?: Document }).document;
    if (!doc) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey || e.altKey || reconnecting) return;
      const t = e.target as { tagName?: string } | null;
      if (t?.tagName === "INPUT" || t?.tagName === "TEXTAREA") return;
      const n = Number(e.key);
      if (n >= 1 && n <= Math.min(9, rows.length)) {
        e.preventDefault();
        onOpen(rows[n - 1]!);
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const els = Array.from(
          doc.querySelectorAll<HTMLElement>("[data-testid^='your-space-'], [data-testid='add-space']"),
        );
        if (els.length === 0) return;
        sel.current = (sel.current + (e.key === "ArrowDown" ? 1 : -1) + els.length) % els.length;
        els[sel.current]?.focus();
      }
    };
    doc.addEventListener("keydown", onKey);
    return () => doc.removeEventListener("keydown", onKey);
  }, [rows, reconnecting, onOpen]);
  // one row per Space: built in a loop, not a list of rows
  const list: ReactElement[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    list.push(
      <Door
        key={row.address}
        testID={`your-space-${i}`}
        icon="team"
        lead={<SpaceFace name={row.name} image={row.image} person={row.person} quiet={row.state === "out"} />}
        title={row.name}
        hint={rowHint(row)}
        {...(i < 9 ? { n: String(i + 1) } : {})}
        {...(row.state === "browser" ? { out: true } : {})}
        {...(reconnecting === row.address ? { status: RECONNECTING } : {})}
        disabled={!!reconnecting && reconnecting !== row.address}
        onPress={() => onOpen(row)}
      />,
    );
  }
  return (
    <JoinFrame>
      <Panel {...(onBack ? { bar: <Bar onBack={onBack} cont={null} /> } : {})}>
        <Step id="your-spaces">
          <Title title="Your Spaces" />
          <View testID="your-spaces" accessibilityLabel="Your Spaces" style={{ gap: 6, marginTop: 22 }}>
            {list}
            <Door testID="add-space" icon="plus" title="Add a Space" light disabled={!!reconnecting} onPress={onAdd} />
          </View>
        </Step>
      </Panel>
    </JoinFrame>
  );
}

/** What Clear old data deletes. */
export const CLEAR_NOTE = "Clear old data removes this browser's saved copy. Your sign-in stays.";

/**
 * A Space that could not be reached, after the quiet retries: its name, what that means, Try again, and under it the fixes that fit where the person is (Clear old data in a browser that
 * holds some, Open in browser in the desktop app). While `reconnecting` the same sheet says so and nothing can be pressed twice.
 */
export function NotAnswering({
  space,
  title,
  sub,
  reconnecting,
  checking,
  onRetry,
  onClear,
  onBrowser,
  others,
  onBack,
}: {
  space: string;
  title?: string;
  sub?: string;
  reconnecting?: boolean;
  /** The screen is asking again by itself every few seconds (a relay Space that is asleep). */ checking?: boolean;
  onRetry(): void;
  /** Remove this browser's old worker and cached pages for the Space; the saved sign-in stays. */ onClear?:
    | (() => void)
    | undefined;
  onBrowser?: (() => void) | undefined;
  /** More ways on, one row each, in the words given (another saved address of the Space). */
  others?: readonly { key: string; label: string; onPress(): void }[] | undefined;
  onBack?: (() => void) | undefined;
}): ReactElement {
  // one button per other saved address: built in a loop, not a list of rows; five show, the rest behind More (a sixth address is never out of reach)
  const [more, setMore] = useState(false);
  const all = others ?? [];
  const shown = more ? all : all.slice(0, 5);
  const otherButtons: ReactElement[] = [];
  for (let i = 0; i < shown.length; i++) {
    const o = shown[i]!;
    otherButtons.push(
      <Button
        key={o.key}
        quiet
        icon="person"
        testID={`not-answering-other-${i}`}
        label={o.label}
        disabled={!!reconnecting}
        onPress={o.onPress}
      />,
    );
  }
  if (!more && all.length > shown.length)
    otherButtons.push(
      <Button
        key="more"
        quiet
        icon="redo"
        testID="not-answering-more"
        label={`${all.length - shown.length} more`}
        disabled={!!reconnecting}
        onPress={() => setMore(true)}
      />,
    );
  return (
    <JoinFrame>
      <Panel
        space={space}
        bar={
          <Bar
            {...(onBack ? { onBack } : {})}
            cont={
              <Button
                testID="not-answering-retry"
                label="Try again"
                busy={!!reconnecting}
                onPress={onRetry}
                disabled={!!reconnecting}
              />
            }
          />
        }
        below={
          <Fixes>
            {onClear ? (
              <Button
                quiet
                icon="trash"
                testID="not-answering-clear"
                label="Clear old data"
                disabled={!!reconnecting}
                onPress={onClear}
              />
            ) : null}
            {onBrowser ? (
              <Button
                quiet
                icon="globe"
                testID="not-answering-browser"
                label="Open in browser"
                disabled={!!reconnecting}
                onPress={onBrowser}
              />
            ) : null}
            {otherButtons}
          </Fixes>
        }
      >
        <Step id="not-answering">
          <Title title={title ?? notAnswering(space)} sub={sub ?? NOT_ANSWERING_SUB} />
          <View style={{ height: 16 }} />
          {reconnecting ? (
            <QuietLine testID="not-answering-line">{RECONNECTING}</QuietLine>
          ) : checking ? (
            <QuietLine testID="not-answering-line">Checking</QuietLine>
          ) : onClear ? (
            // what Clear old data deletes, in one plain line, where the person reads it before pressing
            <QuietLine testID="not-answering-clear-note">{CLEAR_NOTE}</QuietLine>
          ) : (
            <View style={{ minHeight: 28 }} />
          )}
        </Step>
      </Panel>
    </JoinFrame>
  );
}

/** A Space on Vyre's relay, opened in the browser by the desktop app (which shows the Space's own sign-in: username and password). It stays in Your Spaces; Open again opens it there once more. */
export function InBrowser({
  space,
  onAgain,
  onBack,
}: {
  space: string;
  onAgain(): void;
  onBack(): void;
}): ReactElement {
  return (
    <JoinFrame>
      <Panel
        space={space}
        bar={
          <Bar onBack={onBack} cont={<Button quiet testID="in-browser-again" label="Open again" onPress={onAgain} />} />
        }
      >
        <Step id="in-browser">
          <Title
            title={`${space} is open in your browser`}
            sub="Sign in there with your username and password. It stays in Your Spaces."
          />
          <View style={{ flexGrow: 1, minHeight: 24 }} />
        </Step>
      </Panel>
    </JoinFrame>
  );
}
