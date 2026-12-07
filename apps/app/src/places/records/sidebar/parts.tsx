// Shared pieces of the Records sidebar and table: stroke icons, faces, small buttons. Colours are skin tokens, so a skin switch repaints with no re-render.
import { createElement } from "react";
import type { ReactElement } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { Avatar } from "../../../../../../ui/src/Avatar/index.tsx";

/** 16 px viewBox stroke icons, from the prototype's Records. */
export const ICON = {
  table: ["M3.5 2.5h9a1 1 0 011 1v9a1 1 0 01-1 1h-9a1 1 0 01-1-1v-9a1 1 0 011-1z", "M2.5 6h11M2.5 9.5h11M6.5 6v7.5"],
  people: [
    "M8 5.5a2.3 2.3 0 11-4.6 0 2.3 2.3 0 014.6 0z",
    "M1.8 13a4.2 4.2 0 018.4 0",
    "M10.5 3.5a2.3 2.3 0 010 4.4",
    "M12 9.2a4.2 4.2 0 012.2 3.8",
  ],
  building: [
    "M3.5 13.5v-10a1 1 0 011-1h5a1 1 0 011 1v10",
    "M9.5 7h2a1 1 0 011 1v5.5",
    "M2.5 13.5h11",
    "M6 5h1M6 7.5h1M6 10h1",
  ],
  folder: ["M2.5 4.5a1 1 0 011-1h3l1.5 1.5h4.5a1 1 0 011 1v6.5a1 1 0 01-1 1h-9a1 1 0 01-1-1z"],
  project: [
    "M5 2.5h6A2.5 2.5 0 0113.5 5v6a2.5 2.5 0 01-2.5 2.5H5A2.5 2.5 0 012.5 11V5A2.5 2.5 0 015 2.5z",
    "M5.5 6h5M5.5 8.5h5M5.5 11h2.5",
  ],
  calendar: ["M4.5 3.5h7a2 2 0 012 2v6a2 2 0 01-2 2h-7a2 2 0 01-2-2v-6a2 2 0 012-2z", "M2.5 6.5h11M5.5 2v3M10.5 2v3"],
  agent: ["M5 4.5h6a2 2 0 012 2v3a2 2 0 01-2 2H5a2 2 0 01-2-2v-3a2 2 0 012-2z", "M8 2.5v2M6 8h.01M10 8h.01M6 13.5h4"],
  globe: [
    "M13.5 8a5.5 5.5 0 11-11 0 5.5 5.5 0 0111 0z",
    "M2.5 8h11M8 2.5c1.6 1.6 2.4 3.4 2.4 5.5S9.6 11.9 8 13.5C6.4 11.9 5.6 10.1 5.6 8S6.4 4.1 8 2.5z",
  ],
  sync: ["M13 6A5 5 0 004.2 4.2L3 5.5M3 2.5v3h3", "M3 10a5 5 0 008.8 1.8L13 10.5M13 13.5v-3h-3"],
  map: ["M2.5 4l3.5-1.5 4 1.5 3.5-1.5v9.5L10 13.5 6 12l-3.5 1.5z", "M6 2.5V12M10 4v9.5"],
  schema: ["M8 2.5v3M4 9.5V8h8v1.5M8 5.5V8M4 9.5h.01M12 9.5h.01M3 9.5h2v3H3zM11 9.5h2v3h-2zM7 2.5h2v3H7z"],
  board: ["M2.5 3.5h3.2v9H2.5zM6.4 3.5h3.2v5.5H6.4zM10.3 3.5h3.2v7.5h-3.2z"],
  gallery: ["M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9z"],
  list: ["M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01"],
  users: ["M8 5.5a2.3 2.3 0 11-4.6 0 2.3 2.3 0 014.6 0z", "M1.8 13a4.2 4.2 0 018.4 0"],
  chevd: ["M3.5 6l4.5 4.5L12.5 6"],
  chevr: ["M6 3.5l4.5 4.5L6 12.5"],
  plus: ["M8 3v10M3 8h10"],
  filter: ["M2.5 4.5h11M4.5 8h7M6.5 11.5h3"],
  sort: ["M5 3v10M2.5 10.5L5 13l2.5-2.5", "M11 13V3M8.5 5.5L11 3l2.5 2.5"],
  group: ["M3 4h10M5.5 8h7.5M5.5 12h7.5M3 8h.01M3 12h.01"],
  eye: ["M1.8 8S4 3.8 8 3.8 14.2 8 14.2 8 12 12.2 8 12.2 1.8 8 1.8 8z", "M9.8 8a1.8 1.8 0 11-3.6 0 1.8 1.8 0 013.6 0z"],
  colour: [
    "M8 2.5c3 0 5.5 2.2 5.5 4.8 0 1.6-1.2 2.4-2.6 2.4H9.6a1 1 0 00-.8 1.6c.5.8.1 2.2-1 2.2-3 0-5.8-2.2-5.8-5.6S5 2.5 8 2.5z",
    "M5.5 7h.01M8 5.2h.01M10.5 7h.01",
  ],
  find: ["M11.5 7a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0z", "M10.5 10.5L14 14"],
  link: [
    "M6.8 9.2a2.6 2.6 0 003.7 0l2-2a2.6 2.6 0 00-3.7-3.7l-.6.6",
    "M9.2 6.8a2.6 2.6 0 00-3.7 0l-2 2a2.6 2.6 0 003.7 3.7l.6-.6",
  ],
  asc: ["M8 3.5v9M4.5 7L8 3.5 11.5 7"],
  desc: ["M8 12.5v-9M4.5 9L8 12.5 11.5 9"],
  check: ["M3 8.5l3 3 7-7"],
  expand: ["M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5L9 7M2.5 13.5L7 9"],
  invoice: ["M4 2.5h8v11l-2-1.2-2 1.2-2-1.2-2 1.2z", "M6 6h4M6 8.5h4"],
  task: ["M13.5 8a5.5 5.5 0 11-11 0 5.5 5.5 0 0111 0z", "M5.8 8.2l1.7 1.7 3-3.2"],
  message: ["M3 3.5h10a1 1 0 011 1v6a1 1 0 01-1 1H7.5L4.5 14v-2.5H3a1 1 0 01-1-1v-6a1 1 0 011-1z"],
  route: [
    "M4 12.5a1.5 1.5 0 100-3 1.5 1.5 0 000 3z",
    "M12 6.5a1.5 1.5 0 100-3 1.5 1.5 0 000 3z",
    "M5.5 11h4a2 2 0 002-2V8",
  ],
  pull: [
    "M4.5 5.2a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM4.5 13.5a1.5 1.5 0 100-3 1.5 1.5 0 000 3z",
    "M4.5 5.2v5.3M11.5 13.5a1.5 1.5 0 100-3 1.5 1.5 0 000 3z",
    "M11.5 10.5V6.5a2 2 0 00-2-2H8",
  ],
  more: ["M3.5 8h.01M8 8h.01M12.5 8h.01"],
  download: ["M8 2.5v7.5M4.8 7.2L8 10.4l3.2-3.2", "M3 12.8h10"],
  lock: ["M4.5 7.5h7v5.5h-7z", "M6 7.5V5.6a2 2 0 014 0v1.9"],
  share: ["M8 5.5a2.3 2.3 0 11-4.6 0 2.3 2.3 0 014.6 0z", "M1.8 13a4.2 4.2 0 018.4 0", "M12 5v4M10 7h4"],
  spark: ["M8 2v3M8 11v3M2 8h3M11 8h3M4 4l2 2M10 10l2 2M12 4l-2 2M6 10l-2 2"],
  issue: ["M13.5 8a5.5 5.5 0 11-11 0 5.5 5.5 0 0111 0z", "M8 8h.01"],
  clock: ["M13.5 8a5.5 5.5 0 11-11 0 5.5 5.5 0 0111 0z", "M8 4.8V8l2.2 1.4"],
  flag: ["M4 13.5v-11", "M4 3h7.5l-1.6 2.7L11.5 8.5H4"],
  lanes: ["M2.5 3.5h11M2.5 8h11M2.5 12.5h11", "M5.5 2.5v2M10 7v2M7 11.5v2"],
  cross: ["M4 4l8 8M12 4l-8 8"],
  card: ["M3.5 3.5h9a1 1 0 011 1v7a1 1 0 01-1 1h-9a1 1 0 01-1-1v-7a1 1 0 011-1z", "M5 6.5h4M5 9h2.5"],
  undo: ["M6 3.5L3 6.5l3 3", "M3 6.5h6.2a3.8 3.8 0 010 7.6H6.5"],
  keys: [
    "M2.5 5h11a1 1 0 011 1v4a1 1 0 01-1 1h-11a1 1 0 01-1-1V6a1 1 0 011-1z",
    "M4.5 7.5h.01M7 7.5h.01M9.5 7.5h.01M5 9.5h6",
  ],
} as const;
export type IconName = keyof typeof ICON;

/** The glyph of a saved view: the one of its kind (table, board, gallery, list), or the filter for a kind this set does not draw. */
export function viewGlyph(kind: string): IconName {
  return kind === "table" || kind === "board" || kind === "gallery" || kind === "list" ? kind : "filter";
}

/** The glyph a record type's `icon` names; an icon this set does not draw falls back to the table. */
export function typeIcon(icon: string): IconName {
  const known: Record<string, IconName> = {
    table: "table",
    users: "people",
    people: "people",
    person: "people",
    contact: "people",
    contacts: "people",
    building: "building",
    company: "building",
    companies: "building",
    folder: "folder",
    project: "project",
    projects: "project",
    calendar: "calendar",
    meeting: "calendar",
    meetings: "calendar",
    agent: "agent",
    agents: "agent",
    globe: "globe",
    site: "globe",
    invoice: "invoice",
    invoices: "invoice",
    task: "task",
    tasks: "task",
    hire: "people",
    hires: "people",
    message: "message",
    messages: "message",
    journey: "route",
    route: "route",
    pull: "pull",
    issue: "issue",
  };
  return known[icon] ?? "table";
}

/** One stroke icon. Web only (an SVG); other platforms draw nothing until their own icon set lands. */
export function Glyph({
  name,
  size = 15,
  color = "var(--ink-3)",
  width,
}: {
  name: IconName;
  size?: number;
  color?: string;
  width?: number;
}): ReactElement | null {
  if (Platform.OS !== "web") return null;
  const paths: ReactElement[] = [];
  for (const d of ICON[name]) paths.push(createElement("path", { key: d, d, fill: "none" }));
  return createElement(
    "svg",
    {
      viewBox: "0 0 16 16",
      width: size,
      height: size,
      "aria-hidden": true,
      style: {
        display: "block",
        flex: "none",
        stroke: color,
        strokeWidth: width ?? 1.4,
        strokeLinecap: "round",
        strokeLinejoin: "round",
      },
    },
    ...paths,
  );
}

/** A person is a round marble seeded by the id (the name when no id is passed): the shared Avatar. */
export function Face({
  name,
  seedId,
  size = 20,
}: {
  name: string;
  seedId?: string | undefined;
  size?: number;
}): ReactElement {
  return (
    <View aria-hidden testID={`face-${name}`} style={{ width: size, height: size, flexShrink: 0 }}>
      <Avatar name={name} seedId={seedId} kind="person" size={size} />
    </View>
  );
}

/**
 * Where a menu opens for a press: under the pointer when the press has one, otherwise under the button that was pressed (its left edge, its bottom). A press from the keyboard or from
 * code has no pointer position, and the menu must land in the same place as it does for a click (brief rule 26).
 */
export function pointOf(e: unknown): { x: number; y: number } {
  const ev = e as { nativeEvent?: { pageX?: number; pageY?: number }; currentTarget?: Anchor; target?: Anchor };
  const ok = (v: number | undefined): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const x = ok(ev.nativeEvent?.pageX),
    y = ok(ev.nativeEvent?.pageY);
  if (x !== 0 || y !== 0) return { x, y };
  const box = (ev.currentTarget ?? ev.target)?.getBoundingClientRect?.();
  return box ? { x: box.left, y: box.bottom } : { x, y };
}
interface Anchor {
  getBoundingClientRect?: () => { left: number; bottom: number };
}

/** Where a menu opened from a button goes: under the button's left edge, whether it was pressed, clicked from code or opened by the keyboard (rule 26). Falls back to the press point. */
export function anchorOf(e: unknown): { x: number; y: number } {
  const box = (
    e as { currentTarget?: { getBoundingClientRect?: () => { left: number; bottom: number } } }
  ).currentTarget?.getBoundingClientRect?.();
  if (box && Number.isFinite(box.left) && Number.isFinite(box.bottom)) return { x: box.left, y: box.bottom + 4 };
  return pointOf(e);
}

/** A quiet header button: an icon, a label that drops away on a phone, and what it applies ("Sort", "Name"). Lit when something is applied. */
export function HeadButton({
  icon,
  label,
  detail,
  on = false,
  testID,
  onPress,
  bare = false,
  filled = false,
}: {
  icon: IconName;
  label: string;
  detail?: string | undefined;
  on?: boolean;
  testID?: string;
  onPress: (x: number, y: number) => void;
  bare?: boolean;
  filled?: boolean;
}): ReactElement {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={detail ? `${label}, ${detail}` : label}
      accessibilityState={{ selected: on }}
      testID={testID}
      onPress={(e) => {
        const p = anchorOf(e);
        onPress(p.x, p.y);
      }}
      style={({ hovered }: { hovered?: boolean }) => [
        s.hb,
        filled ? { backgroundColor: "var(--accent)" } : hovered === true && s.hbOver,
        filled && hovered === true && s.hbFilledOver,
      ]}
    >
      <Glyph name={icon} size={14} color={filled ? "var(--accent-ink)" : on ? "var(--accent)" : "var(--ink-2)"} />
      {bare ? null : <Text style={[s.hbText, on && s.hbOn, filled && s.hbFilledText]}>{label}</Text>}
      {detail && !bare ? <Text style={s.hbDetail}>{detail}</Text> : null}
    </Pressable>
  );
}

export const s = StyleSheet.create({
  hb: { height: 28, paddingHorizontal: 7, borderRadius: 7, flexDirection: "row", alignItems: "center", gap: 6 },
  hbOver: { backgroundColor: "var(--hover)" as string },
  hbFilledOver: { opacity: 0.88 },
  hbFilledText: { color: "var(--accent-ink)" as string },
  hbText: { fontSize: 12.5, fontWeight: "500", color: "var(--ink-2)" as string },
  hbOn: { color: "var(--accent)" as string },
  hbDetail: { fontSize: 12, color: "var(--ink-3)" as string },
});

/** The prototype's brand tiles for a synced type: the app's colour with its mark in white. */
const BRANDS: Record<string, { color: string; path: string }> = {
  hubspot: {
    color: "#FF7A59",
    path: "M18.164 7.93V5.084a2.198 2.198 0 001.267-1.978v-.067A2.2 2.2 0 0017.238.845h-.067a2.2 2.2 0 00-2.193 2.193v.067a2.196 2.196 0 001.252 1.973l.013.006v2.852a6.22 6.22 0 00-2.969 1.31l.012-.01-7.828-6.095A2.497 2.497 0 104.3 4.656l-.012.006 7.697 5.991a6.176 6.176 0 00-1.038 3.446c0 1.343.425 2.588 1.147 3.607l-.013-.02-2.342 2.343a1.968 1.968 0 00-.58-.095h-.002a2.033 2.033 0 102.033 2.033 1.978 1.978 0 00-.1-.595l.005.014 2.317-2.317a6.247 6.247 0 104.782-11.134l-.036-.005zm-.964 9.378a3.206 3.206 0 113.215-3.207v.002a3.206 3.206 0 01-3.207 3.207z",
  },
  github: {
    color: "#3D444D",
    path: "M12 .3a12 12 0 00-3.800 23.400c.600.100.800-.300.800-.600v-2c-3.300.700-4-1.600-4-1.600-.600-1.400-1.400-1.800-1.400-1.800-1-.700.100-.700.100-.700 1.200.100 1.800 1.200 1.800 1.200 1 1.800 2.800 1.300 3.500 1 .100-.800.400-1.300.700-1.600-2.700-.300-5.500-1.300-5.500-5.900 0-1.300.500-2.400 1.200-3.200-.100-.400-.500-1.600.100-3.200 0 0 1-.300 3.300 1.200a11.500 11.500 0 016 0c2.300-1.500 3.300-1.200 3.300-1.200.700 1.700.200 2.900.100 3.200.800.800 1.200 1.900 1.200 3.200 0 4.600-2.800 5.600-5.500 5.900.400.400.800 1.100.800 2.200v3.300c0 .300.200.700.800.600A12 12 0 0012 .3",
  },
};

/** The sidebar's tile for a record type: the type's icon on a soft tile of its hue, or the brand tile of the app it is synced from. */
export function TypeTile({
  icon,
  hue,
  syncedFrom,
  size = 18,
}: {
  icon: IconName;
  hue: number;
  syncedFrom?: string | undefined;
  size?: number;
}): ReactElement | null {
  if (Platform.OS !== "web") return null;
  const brand = syncedFrom !== undefined ? BRANDS[syncedFrom.toLowerCase()] : undefined;
  if (brand) {
    return createElement(
      "span",
      {
        "aria-hidden": true,
        "data-testid": `brand-${syncedFrom}`,
        style: {
          width: size,
          height: size,
          borderRadius: "28%",
          background: brand.color,
          display: "grid",
          placeItems: "center",
          flex: "none",
        },
      },
      createElement(
        "svg",
        { viewBox: "0 0 24 24", width: "64%", height: "64%", fill: "#fff" },
        createElement("path", { d: brand.path }),
      ),
    );
  }
  return createElement(
    "span",
    {
      "aria-hidden": true,
      style: {
        width: size,
        height: size,
        borderRadius: 5,
        display: "grid",
        placeItems: "center",
        flex: "none",
        background: `color-mix(in srgb, hsl(${hue}, 70%, 55%) 20%, transparent)`,
      },
    },
    createElement(Glyph, {
      name: icon,
      size: 12,
      color: `color-mix(in srgb, hsl(${hue}, 70%, 48%) 75%, var(--ink))`,
      width: 1.5,
    }),
  );
}

/** The hue of a type's tile (the prototype's TYHUE, and a spread for the rest). */
export function typeHue(key: string): number {
  const known: Record<string, number> = {
    clients: 250,
    projects: 160,
    invoices: 35,
    meetings: 205,
    tasks: 330,
    agents: 285,
    hires: 185,
    messages: 10,
  };
  return known[key] ?? key.split("").reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 360;
}
