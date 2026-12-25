// Files > list (spec 3.5, 2.16): a folder, Recent, Shared with me, Trash or Knowledge as one list, Finder-grade. Click selects; Cmd-click toggles; Shift-click ranges; arrows move;
// Cmd-A selects all; Space opens Quick Look; Enter opens; Delete moves to the Trash. Drag the selection onto a folder line, or onto a folder in the tree, to move it; hold a drag over a
// folder and it opens (spring-load). Every line is a ui/Row with an icon in the leading slot and the Modified, Made by, Size and Kind columns in the trailing slot; right-click opens the line's menu.
// P-L9e_01b: the header is the shared Toolbar (breadcrumb, sort button, list/grid toggle) in ../Toolbar.tsx, the column header and the grid tiles are in ../FileList.tsx. (Path mapping: the
// packet's FileList.tsx and Toolbar.tsx sit beside the list/ folder, and the wiring is here.)
import { openIn, takeOpenHow } from "../../../shell/tabs/open-how.ts";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Platform, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Row } from "../../../../../../ui/src/Row/index.tsx";
import { States } from "../../../../../../ui/src/States/index.tsx";
import { VirtualList } from "../../../../../../ui/src/VirtualList/index.tsx";
import { menuTrigger, useMenu } from "../../../../../../ui/src/Menu/index.tsx";
import type { MenuEntry } from "../../../../../../ui/src/Menu/index.tsx";
import { openEntries } from "../../../../../../ui/src/Menu/open-entries.ts";
import { useFilesData, useFolderNodes, useLive, useOnline, useOptionalFilesData, useSource } from "../tree/data.tsx";
import {
  SORTS,
  SORT_LABEL,
  WHERE_LABEL,
  createSpring,
  crumbs,
  dragPayload,
  dropMoves,
  emptyIcon,
  emptyText,
  fileLine,
  folderLine,
  kindLabel,
  parsePayload,
  tileLabel,
  sizeText,
  sortLines,
  sourceOf,
  updatedText,
} from "../tree/model.ts";
import type { Line, SortKey, Spring } from "../tree/model.ts";
import { restoreCall, trashCall } from "../tree/model.ts";
import { Glyph, iconOfKind } from "../tree/parts.tsx";
import { GOOGLE_KIND_WORD, SourcedLead, googleAppOf } from "../marks.tsx";
import { openInLabel, openInProvider, openInWords } from "../open-in.ts";
import { useFilesState } from "../tree/state.tsx";
import {
  ColumnHeader,
  GridRow,
  LIST_ROW,
  LineMarks,
  RowCells,
  ThumbTile,
  Tile,
  TypeTile,
  WIDE,
  chunk,
  gridKey,
  gridLayout,
} from "../FileList.tsx";
import { Toolbar, crumbTrail } from "../Toolbar.tsx";
import { DragWrap, dragAttrs, useBox, useDragDelegation } from "./DragWrap.tsx";
import type { DragHandlers, DragRegistry } from "./DragWrap.tsx";
import { StagedBanner } from "./StagedBanner.tsx";
import { MoveAskSheet } from "./MoveAsk.tsx";
import { askMove } from "../tree/model.ts";
import type { MoveAsk as MoveAskState } from "../tree/model.ts";
import { AccessControl, AccessPopover, FolderBadge, LayerBadge, ReviewLine, useAgentStates } from "./AgentAccess.tsx";
import { GoalFolderHead } from "../../chats/goals/GoalFolderHead.tsx";
import { QuickLook } from "./QuickLook.tsx";
import { canSignFile } from "../sign/model.ts";
import { DropZone } from "../../../../../../ui/src/FileDrop/index.tsx";
import type { DroppedFile } from "../../../../../../ui/src/FileDrop/index.tsx";
import { TimePop } from "../../../../../../ui/src/Time/index.tsx";
import { tellIfRefused } from "../tree/refusal.ts";
import { AgentTrashRows, useTrashAgents } from "./AgentTrash.tsx";
import type { TrashAgent } from "./AgentTrash.tsx";
import { DeleteForGoodSheet } from "./DeleteForGood.tsx";
import type { ForGood } from "./DeleteForGood.tsx";

const DOUBLE_MS = 450;
const lineKey = (l: Line): string => l.key;
/** The slot a line sits in: the list row is 38 px and the Row paints 28 inside it, 6 px in from each side. */
/** The phone shows a name and one secondary line: the Row with a note is 44 px, in the same 5 px slot. */
const PHONE_ROW = 54;
const PHONE_BELOW = 700;
const LINE_STYLE = { margin: "5px 6px", width: "calc(100% - 12px)" } as const;

/** The line's menu: open, Quick Look, share and rename where they apply, and the Trash (or Restore from it). */
export function lineMenuEntries(
  lines: readonly Line[],
  inTrash: boolean,
  h: {
    open(l: Line): void;
    /** Open it as a tab beside this one (D2: the row's menu, Cmd-press, middle-press). Left out where the shell has no tabs. */
    openTab?(l: Line): void;
    quickLook(l: Line): void;
    share?(l: Line): void;
    /** Who may open a file (the Share sheet); left out where the shell has none. */ shareFile?(l: Line): void;
    /** Send a PDF for signature (the one signing sheet); left out where the shell has none. */
    signFile?(l: Line): void;
    rename(l: Line): void;
    trash(ls: readonly Line[]): void;
    restore(ls: readonly Line[]): void;
    /** From Trash: delete this one for good (it asks first). */
    forGood?(l: Line): void;
    star?(l: Line): void;
    resolve?(l: Line): void;
    openIn?(l: Line): void;
  },
): MenuEntry[] {
  const one = lines.length === 1 ? lines[0] : undefined;
  const out: MenuEntry[] = [];
  if (inTrash)
    return [
      { label: lines.length === 1 ? "Restore" : `Restore ${lines.length} Items`, onSelect: () => h.restore(lines) },
      ...(one && h.forGood
        ? [{ label: "Delete for Good\u2026", danger: true, onSelect: () => h.forGood?.(one) } as MenuEntry]
        : []),
    ];
  if (one) {
    if (one.conflict === true && h.resolve)
      out.push({ label: "Resolve Conflict…", onSelect: () => h.resolve?.(one) }, { separator: true });
    // the keys shown are the keys the list answers to: Enter opens, Space looks, F2 renames, Delete trashes
    out.push(...openEntries({ open: () => h.open(one), ...(h.openTab ? { openTab: () => h.openTab?.(one) } : {}) }), {
      label: "Quick Look",
      hint: "Space",
      onSelect: () => h.quickLook(one),
    });
    // a file from a connected folder also opens in the app it lives in (Google Docs, Word, Excel, Dropbox)
    const app = one.type === "file" && h.openIn ? openInLabel(one) : null;
    if (app !== null) out.push({ label: openInWords(app), onSelect: () => h.openIn?.(one) });
    if (one.type === "file" && h.star)
      out.push({ label: one.starred === true ? "Remove Star" : "Star", onSelect: () => h.star?.(one) });
    if (one.type === "folder" && h.share) out.push({ label: "Share…", onSelect: () => h.share?.(one) });
    if (one.type === "file" && h.shareFile) out.push({ label: "Share…", onSelect: () => h.shareFile?.(one) });
    if (one.type === "file" && h.signFile && canSignFile(one.name, one.mime))
      out.push({ label: "Send for Signature…", onSelect: () => h.signFile?.(one) });
    out.push({ label: "Rename…", hint: "F2", onSelect: () => h.rename(one) });
    out.push({ separator: true });
  }
  out.push({
    label: lines.length === 1 ? "Move to Trash" : `Move ${lines.length} Items to Trash`,
    danger: true,
    hint: "\u232b",
    onSelect: () => h.trash(lines),
  });
  return out;
}

/** The more menu: hidden files, Select All, and the Trash (it left the sidebar), with how many it holds. */
export function moreMenuEntries(h: {
  showHidden: boolean;
  trashCount: number;
  toggleHidden(): void;
  selectAll(): void;
  openTrash(): void;
}): MenuEntry[] {
  return [
    { label: "Show Hidden Files", checked: h.showHidden, onSelect: h.toggleHidden },
    { label: "Select All", onSelect: h.selectAll },
    { separator: true },
    { label: "Trash", ...(h.trashCount > 0 ? { count: h.trashCount } : {}), onSelect: h.openTrash },
  ];
}

/** The New menu: a folder, and an upload where the place has one. Each opens the shell's sheet for it. */
export function newMenuEntries(h: {
  newFolder(): void;
  newNote?: (() => void) | undefined;
  upload?: (() => void) | undefined;
  connect?: (() => void) | undefined;
}): MenuEntry[] {
  const out: MenuEntry[] = [];
  if (h.newNote) out.push({ label: "New Note", onSelect: h.newNote });
  out.push({ label: "New Folder", onSelect: h.newFolder });
  if (h.upload) out.push({ label: "Upload Files…", onSelect: h.upload });
  if (h.connect) out.push({ label: "Connect a Folder…", onSelect: h.connect });
  return out;
}

export function sortMenuEntries(
  sort: string,
  dir: "asc" | "desc",
  pick: (k: (typeof SORTS)[number]) => void,
  setDir: (d: "asc" | "desc") => void,
): MenuEntry[] {
  const out: MenuEntry[] = [{ head: "Sort by" }];
  for (const k of SORTS) out.push({ label: SORT_LABEL[k], checked: sort === k, onSelect: () => pick(k) });
  out.push(
    { separator: true },
    { label: "Ascending", checked: dir === "asc", onSelect: () => setDir("asc") },
    { label: "Descending", checked: dir === "desc", onSelect: () => setDir("desc") },
  );
  return out;
}

/** The frame before data arrives: the header and rows of the real height, so nothing moves when the files land. */
export function ListLoading({ bare = false }: { bare?: boolean }): ReactElement {
  const bars: ReactElement[] = [];
  for (let i = 0; i < 9; i++)
    bars.push(
      <View key={i} style={styles.skRow}>
        <View style={styles.skIcon} />
        <View style={styles.skLines}>
          <View style={[styles.skBar, { width: `${30 + ((i * 11) % 30)}%` }]} />
          <View style={[styles.skBar, styles.skSmall, { width: `${18 + ((i * 7) % 20)}%` }]} />
        </View>
      </View>,
    );
  if (bare)
    return (
      <View testID="files-list-loading" accessibilityLabel="Loading">
        {bars}
      </View>
    );
  return (
    <View style={styles.main} testID="files-list-loading" accessibilityLabel="Loading">
      <View style={styles.head}>
        <Text accessibilityRole="header" style={styles.h1}>
          Files
        </Text>
      </View>
      {bars}
    </View>
  );
}

function List(): ReactElement {
  const data = useFilesData();
  const { state, dispatch } = useFilesState();
  const menu = useMenu();
  const online = useOnline();
  const nodes = useFolderNodes();
  const src = useSource(sourceOf(state.where));
  const agentStates = useAgentStates(state.where.kind === "folder" && state.where.id ? state.where.id : undefined);
  const [accessOpen, setAccessOpen] = useState(data.accessOpen === true);
  const treeRoots = useLive("files.tree", {});
  const trashCount =
    treeRoots.status === "ready" ? (treeRoots.data.roots.find((r) => r.key === "trash")?.count ?? 0) : 0;
  const mods = useRef({ meta: false, shift: false });
  const registry = useRef<DragRegistry>(new Map());
  const [box, setBox] = useBox();
  useDragDelegation(box, registry);
  const last = useRef<{ key: string; at: number }>({ key: "", at: 0 });
  const [over, setOver] = useState<string | null>(null);
  const [ask, setAsk] = useState<MoveAskState | null>(null);
  const [width, setWidth] = useState(0);
  const phoneW = useWindowDimensions().width;
  const phone = phoneW > 0 && phoneW < PHONE_BELOW; // 0 is "not measured yet" (the static page)
  const spring = useRef<Spring | null>(null);
  if (spring.current === null)
    spring.current = createSpring((id) => dispatch({ type: "go", where: { kind: "folder", id } }));
  useEffect(() => () => spring.current?.cancel(), []);

  const trashAgents = useTrashAgents(state.where.kind === "trash");
  const [forGood, setForGood] = useState<ForGood | null>(null);
  // an agent in Trash is one row of its own above the list, with its folder left out of the lines
  const agentFolders = useMemo(
    () => new Set(trashAgents.flatMap((a) => (a.folderId ? [a.folderId] : []))),
    [trashAgents],
  );
  const lines = useMemo<Line[]>(() => {
    if (src.status !== "ready") return [];
    const all: Line[] = [];
    for (const f of src.data.folders ?? [])
      if (!(state.where.kind === "trash" && agentFolders.has(f.folderId))) all.push(folderLine(f));
    for (const f of src.data.files) if (state.where.kind !== "starred" || f.starred === true) all.push(fileLine(f));
    return sortLines(
      state.showHidden ? all : all.filter((l) => !l.name.startsWith(".")),
      state.sort,
      state.dir,
      data.nameOf,
    );
  }, [src, state.sort, state.dir, state.showHidden, state.where.kind, data, agentFolders]);
  const order = useMemo(() => lines.map((l) => l.key), [lines]);
  const byKey = useMemo(() => new Map(lines.map((l) => [l.key, l] as const)), [lines]);
  const c = data.clock();
  const grid = state.view === "grid";
  const wide = width === 0 || width >= WIDE; // 0 is "not measured yet" (the static page)
  const layout = gridLayout(width === 0 ? 900 : width);
  const inTrash = state.where.kind === "trash";

  const openHere = (l: Line): void => {
    if (l.type === "folder") dispatch({ type: "go", where: { kind: "folder", id: l.id } });
    else data.nav.openFile(l.id);
  };
  // a plain press shows it in this tab; Cmd-press, the middle button and the menu's "Open in New Tab" open a tab beside this one (tabs/open-rule.ts)
  const openAs = (l: Line, how: "tab" | "behind"): void => {
    if (l.type === "folder" && data.nav.openFolder) {
      const f = data.nav.openFolder;
      openIn(how, () => f(l.id));
    } else if (l.type === "file") openIn(how, () => data.nav.openFile(l.id));
    else openHere(l);
  };
  const open = (l: Line): void => {
    const how = takeOpenHow();
    if (how !== "here") openAs(l, how);
    else openHere(l);
  };
  const toTrash = (ls: readonly Line[]): void => {
    for (const l of ls) {
      const c = trashCall(l.type, l.id);
      tellIfRefused(data.call(c.cap, c.input), `Could not move ${l.name} to Trash`);
    }
    dispatch({ type: "clear" });
  };
  const restore = (ls: readonly Line[]): void => {
    for (const l of ls) {
      const c = restoreCall(l.type, l.id);
      tellIfRefused(data.call(c.cap, c.input), `Could not restore ${l.name}`);
    }
    dispatch({ type: "clear" });
  };
  const selectedLines = (): Line[] =>
    state.selection.map((k) => byKey.get(k)).filter((l): l is Line => l !== undefined);

  const lineMenu = (l: Line, x: number, y: number): void => {
    dispatch({ type: "context", key: l.key });
    if (phone && !state.selection.includes(l.key))
      dispatch({ type: "click", order, key: l.key, mods: { meta: state.selection.length > 0, shift: false } });
    const picked = state.selection.includes(l.key) ? selectedLines() : [l];
    menu.show(
      lineMenuEntries(picked, inTrash, {
        open: openHere,
        openTab: (t) => openAs(t, "tab"),
        quickLook: (t) => dispatch({ type: "quicklook", key: t.key }),
        ...(data.nav.shareFolder ? { share: (t: Line) => data.nav.shareFolder?.(t.id) } : {}),
        ...(data.nav.shareFile ? { shareFile: (t: Line) => data.nav.shareFile?.(t.id, t.name) } : {}),
        ...(data.nav.signFile ? { signFile: (t: Line) => data.nav.signFile?.(t.id, t.name) } : {}),
        rename: (t) => data.nav.renameEntry(t.type, t.id, t.name),
        trash: toTrash,
        restore,
        forGood: (l) => setForGood({ kind: l.type, id: l.id, name: l.name }),
        star: (t) => void data.call("files.star", { fileId: t.id, starred: t.starred !== true }),
        ...(data.nav.resolveConflict ? { resolve: (t: Line) => data.nav.resolveConflict?.(t.id) } : {}),
        ...(data.nav.openExternal
          ? {
              openIn: (t: Line) => void openInProvider(data.call, data.nav.openExternal as (url: string) => void, t.id),
            }
          : {}),
      }),
      x,
      y,
    );
  };

  const drop = (target: Line, payload: string): void => {
    const here = (it: { type: "file" | "folder"; id: string }): string | null =>
      byKey.get(`${it.type}:${it.id}`)?.folderId ?? null;
    const planned = dropMoves(parsePayload(payload), target.id, here);
    const ask = askMove(
      parsePayload(payload),
      { id: target.id, source: target.source },
      (it) => byKey.get(`${it.type}:${it.id}`),
      planned,
    );
    if (ask !== null) setAsk(ask);
    else for (const m of planned) tellIfRefused(data.call(m.cap, m.input), "Could not move it");
    spring.current?.cancel();
    setOver(null);
    dispatch({ type: "clear" });
  };

  const onKeyDown = (ev: {
    key?: string;
    shiftKey?: boolean;
    metaKey?: boolean;
    ctrlKey?: boolean;
    preventDefault?: () => void;
  }): void => {
    const k = ev.key;
    if (k === "ArrowDown" || k === "ArrowUp" || (grid && (k === "ArrowRight" || k === "ArrowLeft"))) {
      ev.preventDefault?.();
      const dir = k === "ArrowDown" || k === "ArrowRight" ? 1 : -1;
      const step = grid && (k === "ArrowDown" || k === "ArrowUp") ? layout.per : 1;
      if (state.quickLook !== null) {
        const at = order.indexOf(state.quickLook);
        const next = order[Math.max(0, Math.min(order.length - 1, at + dir * step))];
        if (next) dispatch({ type: "quicklook", key: next });
      } else for (let i = 0; i < step; i++) dispatch({ type: "arrow", order, dir, shift: ev.shiftKey === true });
    } else if ((k === "a" || k === "A") && (ev.metaKey === true || ev.ctrlKey === true)) {
      ev.preventDefault?.();
      dispatch({ type: "all", order });
    } else if (k === "Escape") dispatch({ type: "clear" });
    else if (k === " ") {
      ev.preventDefault?.();
      const cur = state.selection[state.selection.length - 1];
      dispatch({ type: "quicklook", key: state.quickLook !== null ? null : (cur ?? null) });
    } else if (k === "Enter") {
      const cur = state.selection[state.selection.length - 1];
      const l = cur ? byKey.get(cur) : undefined;
      if (l) {
        ev.preventDefault?.();
        // Cmd-Enter (Ctrl on Windows and Linux) opens it as a tab beside this one, with Shift left behind; Enter shows it in this tab
        if (ev.metaKey === true || ev.ctrlKey === true) openAs(l, ev.shiftKey === true ? "behind" : "tab");
        else open(l);
      }
    } else if ((k === "Delete" || k === "Backspace") && state.selection.length > 0 && !inTrash) {
      ev.preventDefault?.();
      toTrash(selectedLines());
    }
  };

  const press = (l: Line): void => {
    // a phone has no double tap to open and no modifier keys: one tap opens the folder or the file (it used to only select the row, and nothing seemed to happen)
    if (phone) {
      last.current = { key: l.key, at: 0 };
      // a row is selected by a long press (its menu opens too); while something is selected a tap adds or removes a row, and with nothing selected a tap opens
      if (state.selection.length > 0)
        dispatch({ type: "click", order, key: l.key, mods: { meta: true, shift: false } });
      else open(l);
      return;
    }
    const now = Date.now();
    const dbl = last.current.key === l.key && now - last.current.at < DOUBLE_MS;
    last.current = { key: l.key, at: now };
    if (dbl) {
      open(l);
      return;
    }
    dispatch({ type: "click", order, key: l.key, mods: mods.current });
    mods.current = { meta: false, shift: false };
  };
  const handlersOf = (l: Line): DragHandlers => ({
    payload: () => dragPayload(state, l.key),
    folder: l.type === "folder",
    onMods: (m) => {
      mods.current = m;
    },
    onOver: () => {
      setOver(l.key);
      spring.current?.enter(l.id);
    },
    onLeave: () => {
      setOver((o) => (o === l.key ? null : o));
      spring.current?.leave(l.id);
    },
    onDrop: (payload) => drop(l, payload),
  });
  const dragged = (l: Line, child: ReactElement): ReactElement => (
    <DragWrap
      fkey={l.key}
      registry={registry}
      props={menuTrigger((x, y) => lineMenu(l, x, y))}
      handlers={handlersOf(l)}
    >
      {child}
    </DragWrap>
  );
  const whenOf = (l: Line): string => updatedText(l.updatedAt, c.now, c.offsetMin);
  const byOf = (l: Line): string | null => (l.updatedBy === null ? null : data.nameOf(l.updatedBy));
  const sizeOfLine = (l: Line): string =>
    l.type === "folder" ? `${l.items} item${l.items === 1 ? "" : "s"}` : sizeText(l.size);
  const kindOfLine = (l: Line): string => {
    const app = l.type === "file" ? googleAppOf(l) : null;
    return `${app !== null ? GOOGLE_KIND_WORD[app] : kindLabel(l.kind)}${l.source ? ` \u00b7 ${l.source}` : ""}`;
  };

  // Redaction for AI: each line's badge, read from files.agent_states for the open folder
  const layerOf = (l: Line): ReactElement | null => {
    if (!agentStates) return null;
    if (l.type === "file") {
      const f = agentStates.files.find((x) => x.fileId === l.id);
      return f && f.state !== "clear" ? (
        <LayerBadge state={f.state} waiting={f.waiting} name={data.nameOf} compact={phone} />
      ) : null;
    }
    const fo = agentStates.folders.find((x) => x.folderId === l.id);
    return fo && (fo.own || fo.needs > 0) ? (
      <FolderBadge value={fo.value} own={fo.own} needs={fo.needs} compact={phone} />
    ) : null;
  };
  // on the web the line is the shared Row (one plain element) carrying the drag attributes and the menu trigger; the drag itself is delegated from the list's box
  const renderLine = (l: Line): ReactElement => {
    registry.current.set(l.key, handlersOf(l));
    const row = (
      <Row
        id={`line:${l.key}`}
        title={l.name}
        {...(l.starred === true || l.conflict === true || layerOf(l) !== null
          ? {
              titleMarks: (
                <View style={styles.marksRow}>
                  <LineMarks
                    starred={l.starred === true}
                    conflict={l.conflict === true}
                    onResolve={data.nav.resolveConflict ? () => data.nav.resolveConflict?.(l.id) : undefined}
                  />
                  {layerOf(l)}
                </View>
              ),
            }
          : {})}
        selected={state.selection.includes(l.key)}
        hovered={over === l.key}
        leading={
          <SourcedLead
            line={l}
            gap={10}
            base={
              l.type === "file" && l.thumb ? (
                <ThumbTile fileId={l.id} label={tileLabel(l.name, l.kind)} icon={iconOfKind(l.kind)} />
              ) : (
                <TypeTile label={tileLabel(l.name, l.kind)} icon={iconOfKind(l.kind)} folder={l.type === "folder"} />
              )
            }
          />
        }
        {...(phone
          ? { note: [whenOf(l), sizeOfLine(l)].filter((x) => x !== "").join(" \u00b7 ") }
          : {
              trailing:
                l.updatedAt > 0 ? (
                  <TimePop at={l.updatedAt}>
                    <RowCells
                      wide={wide}
                      cells={{ when: whenOf(l), by: byOf(l), size: sizeOfLine(l), kind: kindOfLine(l) }}
                    />
                  </TimePop>
                ) : (
                  <RowCells
                    wide={wide}
                    cells={{ when: whenOf(l), by: byOf(l), size: sizeOfLine(l), kind: kindOfLine(l) }}
                  />
                ),
            })}
        onPress={() => press(l)}
        domProps={{ ...dragAttrs(l.key), ...menuTrigger((x, y) => lineMenu(l, x, y)), style: LINE_STYLE }}
      />
    );
    return Platform.OS === "web" ? row : dragged(l, <View style={styles.lineSlot}>{row}</View>);
  };
  const renderTile = (l: Line): ReactElement =>
    dragged(
      l,
      <Tile
        id={l.key}
        name={l.name}
        folder={l.type === "folder"}
        icon={iconOfKind(l.kind)}
        width={layout.tile}
        {...(l.source !== null || l.kind === "google_native"
          ? {
              art: (
                <SourcedLead
                  line={l}
                  size={48}
                  base={
                    <Glyph
                      name={iconOfKind(l.kind)}
                      size={l.type === "folder" ? 54 : 40}
                      color={l.type === "folder" ? "var(--accent)" : "var(--ink-3)"}
                      width={1}
                    />
                  }
                />
              ),
            }
          : {})}
        meta={
          l.type === "folder" ? sizeOfLine(l) : [whenOf(l), sizeText(l.size)].filter((x) => x !== "").join(" \u00b7 ")
        }
        selected={state.selection.includes(l.key)}
        hovered={over === l.key}
        onPress={() => press(l)}
      />,
    );
  const renderGridRow = (r: readonly Line[]): ReactElement => {
    const tiles: ReactElement[] = [];
    for (const l of r) tiles.push(<View key={l.key}>{renderTile(l)}</View>);
    return <GridRow>{tiles}</GridRow>;
  };
  const gridRows = useMemo(() => chunk(lines, layout.per), [lines, layout.per]);

  // the list leaves when a file opens from it and comes back on Back: it returns scrolled where it was (kept per place and folder, for this session)
  const memoryKey = `${state.where.kind}:${state.where.kind === "folder" ? (state.where.id ?? "") : ""}:${state.view}`;
  const scrollMemory = useMemo(
    () => ({ get: () => SCROLLED.get(memoryKey) ?? 0, set: (y: number) => void SCROLLED.set(memoryKey, y) }),
    [memoryKey],
  );
  const title =
    state.where.kind === "folder"
      ? state.where.id === null
        ? "Files"
        : (crumbs(nodes.status === "ready" ? nodes.data : [], state.where.id).pop()?.name ?? "Files")
      : WHERE_LABEL[state.where.kind];
  const path = state.where.kind === "folder" && nodes.status === "ready" ? crumbs(nodes.data, state.where.id) : [];
  const trail = crumbTrail(state.where.kind === "folder" ? path : null, title, state.where.kind);
  const sortBy = (k: SortKey): void => dispatch({ type: "sort", key: k });
  const here = state.where.kind === "folder" ? state.where.id : undefined; // the open folder, null at the top of Files; undefined where the list is not a folder
  const scopeHere =
    (here ? (nodes.status === "ready" ? nodes.data.find((n) => n.id === here)?.scope : undefined) : undefined) ??
    (here === null ? "personal" : "space");
  const upload =
    here !== undefined && data.nav.upload
      ? (): void => {
          data.nav.upload?.(here);
        }
      : undefined;
  const newMenu =
    here !== undefined
      ? (x: number, y: number): void => {
          menu.show(
            newMenuEntries({
              newFolder: () => data.nav.newFolder(scopeHere, here),
              ...(data.nav.takeNote ? { newNote: () => data.nav.takeNote?.() } : {}),
              upload,
              ...(data.nav.connectFolder ? { connect: () => data.nav.connectFolder?.(here) } : {}),
            }),
            x,
            y,
            "other",
          );
        }
      : undefined;
  const moreMenu = (x: number, y: number): void =>
    menu.show(
      moreMenuEntries({
        showHidden: state.showHidden,
        trashCount,
        toggleHidden: () => dispatch({ type: "hidden", on: !state.showHidden }),
        selectAll: () => dispatch({ type: "all", order }),
        openTrash: () => dispatch({ type: "go", where: { kind: "trash" } }),
      }),
      x,
      y,
      "other",
    );
  // On the phone the header keeps New and one "..." menu: sort, the list or grid view, upload, then the folder's own options.
  const phoneMenu = (x: number, y: number): void =>
    menu.show(
      [
        ...sortMenuEntries(state.sort, state.dir, sortBy, (d) => dispatch({ type: "dir", dir: d })),
        { separator: true },
        { label: "As List", checked: state.view === "list", onSelect: () => dispatch({ type: "view", view: "list" }) },
        { label: "As Grid", checked: state.view === "grid", onSelect: () => dispatch({ type: "view", view: "grid" }) },
        ...(upload
          ? [{ separator: true } as MenuEntry, { label: "Upload Files\u2026", onSelect: upload } as MenuEntry]
          : []),
        { separator: true },
        ...moreMenuEntries({
          showHidden: state.showHidden,
          trashCount,
          toggleHidden: () => dispatch({ type: "hidden", on: !state.showHidden }),
          selectAll: () => dispatch({ type: "all", order }),
          openTrash: () => dispatch({ type: "go", where: { kind: "trash" } }),
        }),
      ],
      x,
      y,
      "other",
    );
  const ql = state.quickLook !== null ? byKey.get(state.quickLook) : undefined;

  // files dropped on the list, or pasted while it has focus, upload into the open folder; where the list is not a folder (Recent, Trash) a drop does nothing
  const dropInto =
    here !== undefined && data.nav.uploadFiles
      ? (files: readonly DroppedFile[]): void => {
          data.nav.uploadFiles?.(here, files);
        }
      : undefined;
  return (
    <DropZone
      testID="files-drop"
      onFiles={(files) => dropInto?.(files)}
      enabled={dropInto !== undefined}
      label="Drop to upload"
      style={ZONE}
      radius={0}
    >
      <View style={styles.main} testID="files-list" accessibilityLabel={title}>
        <Toolbar
          crumbs={trail}
          count={
            src.status === "ready"
              ? `${lines.length + (inTrash ? trashAgents.length : 0)} item${lines.length + (inTrash ? trashAgents.length : 0) === 1 ? "" : "s"}${state.selection.length > 0 ? `, ${state.selection.length} selected` : ""}`
              : null
          }
          sortLabel={SORT_LABEL[state.sort]}
          view={state.view}
          onGo={(id) => dispatch({ type: "go", where: { kind: "folder", id } })}
          onSort={(x, y) =>
            menu.show(
              sortMenuEntries(
                state.sort,
                state.dir,
                (k) => dispatch({ type: "sort", key: k }),
                (d) => dispatch({ type: "dir", dir: d }),
              ),
              x,
              y,
              "other",
            )
          }
          onView={(view) => dispatch({ type: "view", view })}
          onBack={state.back.length > 0 ? () => dispatch({ type: "back" }) : undefined}
          onForward={state.forward.length > 0 ? () => dispatch({ type: "forward" }) : undefined}
          onUpload={upload}
          onNew={newMenu}
          onMore={phone ? phoneMenu : moreMenu}
          compact={phone}
          pane={data.pane ? { open: data.pane.open, toggle: data.pane.toggle } : undefined}
          access={
            here && agentStates && !phone ? (
              <AccessControl states={agentStates} open={accessOpen} onToggle={() => setAccessOpen((o) => !o)} />
            ) : undefined
          }
        />
        {here ? <StagedBanner folderId={here} /> : null}
        {ask !== null ? <MoveAskSheet ask={ask} call={data.call} onDone={() => setAsk(null)} /> : null}
        <ReviewLine states={agentStates} onNext={(id) => data.nav.openFile(id)} compact={phone} />
        {here ? (
          <GoalFolderHead
            folderId={here}
            parentName={path.length > 1 ? path[path.length - 2]?.name : undefined}
            call={data.call}
            {...(data.nav.openGoal ? { openGoal: data.nav.openGoal } : {})}
          />
        ) : null}
        {ql ? (
          <QuickLook
            line={ql}
            now={c.now}
            offsetMin={c.offsetMin}
            nameOf={data.nameOf}
            onClose={() => dispatch({ type: "quicklook", key: null })}
            onOpen={() => {
              dispatch({ type: "quicklook", key: null });
              open(ql);
            }}
          />
        ) : null}
        {online ? null : (
          <Text style={styles.offline} accessibilityRole="alert" testID="files-offline">
            Offline, showing your saved copy
          </Text>
        )}
        {src.status === "loading" && src.error ? (
          <States
            kind="error"
            message="Could not load these files"
            next="Check your connection, then try again."
            retryable
            {...(src.error.traceId ? { traceId: src.error.traceId } : {})}
            onRetry={() => (data.screens as { invalidate?: () => void }).invalidate?.()}
          />
        ) : src.status !== "ready" ? (
          <ListLoading bare />
        ) : lines.length === 0 && !(inTrash && trashAgents.length > 0) ? (
          <States
            kind="empty"
            title={emptyText(state.where)}
            icon={emptyIcon(state.where)}
            {...(state.where.kind === "folder" && here !== undefined
              ? {
                  action: upload
                    ? { label: "Add files", onPress: upload }
                    : { label: "New folder", onPress: () => data.nav.newFolder(scopeHere, here) },
                }
              : {})}
          />
        ) : (
          <View
            ref={setBox}
            style={styles.listBox}
            onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}
            {...({ onKeyDown, tabIndex: 0 } as object)}
          >
            {grid ? (
              <>
                {inTrash ? (
                  <AgentTrashRows
                    agents={trashAgents}
                    onDelete={(a: TrashAgent) => setForGood({ kind: "agent", id: a.agentId, name: a.name })}
                  />
                ) : null}
                <VirtualList
                  data={gridRows}
                  rowHeight={layout.height}
                  keyOf={gridKey}
                  renderItem={renderGridRow}
                  scrollMemory={scrollMemory}
                />
              </>
            ) : (
              <>
                {phone ? null : <ColumnHeader sort={state.sort} dir={state.dir} wide={wide} onSort={sortBy} />}
                {inTrash ? (
                  <AgentTrashRows
                    agents={trashAgents}
                    onDelete={(a: TrashAgent) => setForGood({ kind: "agent", id: a.agentId, name: a.name })}
                  />
                ) : null}
                <VirtualList
                  data={lines}
                  rowHeight={phone ? PHONE_ROW : LIST_ROW}
                  keyOf={lineKey}
                  renderItem={renderLine}
                  scrollMemory={scrollMemory}
                />
              </>
            )}
          </View>
        )}
        {menu.element}
        {forGood ? (
          <DeleteForGoodSheet
            target={forGood}
            call={data.call}
            {...(data.nav.openItem ? { openItem: data.nav.openItem } : {})}
            onClose={() => setForGood(null)}
            onDone={() => setForGood(null)}
          />
        ) : null}
        {accessOpen && here && agentStates && !phone ? (
          <AccessPopover
            folderId={here}
            folderName={path[path.length - 1]?.name ?? "This folder"}
            parentName={path[path.length - 2]?.name ?? "Files"}
            states={agentStates}
            onClose={() => setAccessOpen(false)}
          />
        ) : null}
      </View>
    </DropZone>
  );
}

const ZONE = { flex: 1, minWidth: 0 };

/** Where each list was scrolled to, by place and folder. */
const SCROLLED = new Map<string, number>();

export function FilesList(): ReactElement {
  const data = useOptionalFilesData();
  if (!data) return <ListLoading />;
  return <List />;
}

const styles = StyleSheet.create({
  marksRow: { flexDirection: "row", alignItems: "center" },
  main: { flex: 1, minWidth: 0, backgroundColor: "var(--win)" as string },
  head: {
    height: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingLeft: 18,
    paddingRight: 10,
    borderBottomWidth: 1,
    borderBottomColor: "var(--line)" as string,
  },
  lineSlot: { height: LIST_ROW, justifyContent: "center", paddingHorizontal: 6 },
  h1: { margin: 0, fontSize: 14, fontWeight: "600", letterSpacing: -0.07, color: "var(--ink)" as string },
  offline: { fontSize: 12.5, color: "var(--ink-3)" as string, paddingHorizontal: 18, paddingVertical: 6 },
  listBox: { flex: 1 },
  icon: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "var(--sunk)" as string,
    marginRight: 10,
  },
  when: { fontSize: 12, color: "var(--ink-3)" as string, fontVariant: ["tabular-nums"] },
  skRow: { flexDirection: "row", alignItems: "center", gap: 12, height: 44, paddingHorizontal: 18 },
  skIcon: { width: 30, height: 30, borderRadius: 8, backgroundColor: "var(--hover)" as string },
  skLines: { flex: 1, gap: 6 },
  skBar: { height: 9, borderRadius: 5, backgroundColor: "var(--hover)" as string },
  skSmall: { height: 8, opacity: 0.7 },
});
