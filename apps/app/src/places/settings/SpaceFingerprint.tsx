// This device's Space, quietly: the Space's fingerprint, for the person who wants to compare it with another device or an admin. Signing in to a Space reached by its name never asks for this (one way in:
// Space, username, password); it is here to be looked at, not to be confirmed (#933, the owner's rule: no friction).
import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { Section, SettingsRow } from "./ui.tsx";
import { useSettingsData } from "./data.tsx";

/** The fingerprint in groups of four, as it is read aloud: "abcd 1234 ef56 ...". Empty when the Space has none. */
export const spacedFingerprint = (f: string): string => (f.match(/.{1,4}/g) ?? []).join(" ");

export function SpaceFingerprintRow(): ReactElement | null {
  const data = useSettingsData();
  const [print, setPrint] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.resolve(data.call("spaces.get", {})).then(
      (o) => {
        const f = (o as { space?: { fingerprint?: unknown } }).space?.fingerprint;
        if (live && typeof f === "string" && f !== "") setPrint(f);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [data]);
  if (print === null) return null;
  return (
    <Section title="This Space">
      <SettingsRow
        id="device.fingerprint"
        label="Space fingerprint"
        help="The same on every device that is in this Space. Nothing asks you to check it."
        sub={spacedFingerprint(print)}
      />
    </Section>
  );
}
