// The mount sheet (spec 2.16 Mounts, 3.5 Files > mount a folder; screen files.mount-sheet). Three steps in one dialog:
//   1 pick a source: Google Drive, Microsoft 365, This computer, GitHub (keys 1 to 4);
//   2 browse the provider's tree, or search repositories: a tap on a folder goes into it and Choose this folder picks the one you are in (a repository is picked by the tap);
//   3 options: Name, Who can see it, Copy (this computer only: Live only, the default, or Synced copy), Branch (GitHub), Into. Mount makes the folder and starts its first sync; Review changes is on for cloud folders
//     and repositories and is changed later in the folder's sync line.
// Reads come from mounts.browse and mounts.list; the one write is mounts.add, then access.share for the people chosen. Rows are ui/Row with leading and trailing slots (ruling 36).
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { baseName, mountLocalFolder, pickFolders, shellInvoke } from "../../../shell/providers/local-folder-mount.ts";
import type { Invoke } from "../../../shell/providers/local-folder-mount.ts";
import { useMenu } from "../../../../../../ui/src/Menu/index.tsx";
import type { MenuEntry } from "../../../../../../ui/src/Menu/index.tsx";
import { Row } from "../../../../../../ui/src/Row/index.tsx";
import { browse, mountedRows, submitMount } from "./actions.ts";
import type { Listing } from "./actions.ts";
import { useMountsData } from "./data.tsx";
import { Glyph, Mark } from "./icons.tsx";
import type { MarkKind } from "./icons.tsx";
import {
  SOURCES,
  accountKey,
  back,
  canMount,
  mountError,
  canNext,
  chooseSource,
  crumbs,
  defaultName,
  emptyDraft,
  isMounted,
  metaOf,
  next,
  pathKey as pathKeyOf,
  pick,
  chooseHere,
  setQuery,
  sourceOf,
  togglePerson,
  walkInto,
  walkAllowed,
  walkTo,
  whoLabel,
} from "./model.ts";
import type { Accounts, BrowseItem, Draft, MountKind, MountRow, SourceId } from "./model.ts";
import type { DialogAction } from "../../../../../../ui/src/Dialog/index.tsx";
import { ErrorLine, TextBox, IconButton, MenuButton, Segmented, Sheet, TextField, anchorOf } from "./parts.tsx";

export interface MountedInfo {
  mountId: string;
  folderId: string;
  runId: string;
  name: string;
  warning?: string;
}

export interface MountSheetProps {
  onClose(): void;
  onMounted(info: MountedInfo): void;
  /** The folder the mount goes into when the sheet opens from a folder; the Into field can change it. */
  into?: string;
  /** Start somewhere other than step 1 (a link from a "Mount a Repository" button starts at GitHub). */
  initial?: Partial<Draft>;
  /** A listing already in hand (tests and the first paint of a restored sheet); the first fetch is skipped. */
  preload?: { listing: Listing; mounted?: MountRow[] };
  /** The shell's command door (pick_paths). Defaults to the desktop shell's; absent on the web and the phone, where "This computer" only says where local folders are added. */
  invoke?: Invoke | undefined;
  /** The person already chose "This computer" where the sheet was opened from: the folder dialog opens at once. */
  pickNow?: boolean;
}

const markKind = (k: MountKind | SourceId): MarkKind => (k === "microsoft" ? "microsoft" : (k as MarkKind));

type ListState = { status: "loading" } | { status: "ready"; items: BrowseItem[]; next?: string } | { status: "error" };

export function MountSheet({
  onClose,
  onMounted,
  into,
  initial,
  preload,
  invoke = shellInvoke(),
  pickNow = false,
}: MountSheetProps): ReactElement {
  const data = useMountsData();
  const dataRef = useRef(data);
  dataRef.current = data;
  const menu = useMenu();
  const [d, setD] = useState<Draft>(() => ({ ...emptyDraft(into ?? data.folders[0]?.id ?? ""), ...initial }));
  const [list, setList] = useState<ListState>(() =>
    preload
      ? {
          status: "ready",
          items: preload.listing.items,
          ...(preload.listing.next !== undefined ? { next: preload.listing.next } : {}),
        }
      : { status: "loading" },
  );
  const [mounted, setMounted] = useState<MountRow[]>(preload?.mounted ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const skipFirst = useRef(preload !== undefined);
  const [attempt, setAttempt] = useState(0);
  // An account connected from inside the sheet (connect in place) is used at once, before the Space's list is read again.
  const [fresh, setFresh] = useState<Partial<Accounts>>({});
  const accounts = useMemo<Accounts>(() => ({ ...data.accounts, ...fresh }), [data.accounts, fresh]);
  const accountsRef = useRef(accounts);
  accountsRef.current = accounts;
  const [connecting, setConnecting] = useState<SourceId | null>(null);
  // A repository's branches, read when its options open, so the branch is picked and not typed. Null while reading or when the read failed (the field then takes typing).
  const [branches, setBranches] = useState<string[] | null>(null);
  const repo = d.step === 3 && d.source === "github" ? (d.picked?.ref ?? null) : null;
  useEffect(() => {
    setBranches(null);
    if (repo === null) return undefined;
    let live = true;
    void (
      dataRef.current.call("github.branches.list", { repo, limit: 100 }) as Promise<{
        branches: Array<{ name: string }>;
      }>
    ).then(
      (o) => {
        if (!live) return;
        const names = o.branches.map((b) => b.name);
        setBranches(names.length ? names : null);
        if (names.length && !names.includes(d.branch))
          setD((x) => ({
            ...x,
            branch: names.includes("main") ? "main" : names.includes("master") ? "master" : (names[0] as string),
          }));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [repo]);

  useEffect(() => {
    let live = true;
    void mountedRows(dataRef.current.call).then((rows) => {
      if (live && !preload) setMounted(rows);
    });
    return () => {
      live = false;
    };
  }, []);

  const pathKey = pathKeyOf(d);
  useEffect(() => {
    if (d.step !== 2 || d.source === null) return;
    if (skipFirst.current) {
      skipFirst.current = false;
      return;
    }
    let live = true;
    setList({ status: "loading" });
    const t = setTimeout(
      () => {
        const cur = dataRef.current;
        void browse(cur.call, d, accountsRef.current).then(
          (l) => {
            if (!live) return;
            // OneDrive has one drive at its root: open it, so the person lands on their folders and not on a one-row list
            const only = l.items[0];
            if (d.source === "onedrive" && d.path.length === 0 && !d.q && l.items.length === 1 && only?.isFolder) {
              setD((x) => (x.path.length === 0 ? walkInto(x, only) : x));
              return;
            }
            setList({ status: "ready", items: l.items, ...(l.next !== undefined ? { next: l.next } : {}) });
          },
          () => {
            if (live) setList({ status: "error" });
          },
        );
      },
      d.q ? 180 : 0,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [d.step, d.source, pathKey, d.q, attempt]);

  const upd = (patch: Partial<Draft>): void => setD((x) => ({ ...x, ...patch }));
  const source = d.source === null ? null : sourceOf(d.source);

  const more = (): void => {
    if (list.status !== "ready" || list.next === undefined) return;
    const cursor = list.next;
    const keep = list.items;
    void browse(data.call, d, accounts, cursor).then(
      (l) =>
        setList({ status: "ready", items: [...keep, ...l.items], ...(l.next !== undefined ? { next: l.next } : {}) }),
      () => setList({ status: "error" }),
    );
  };

  // one behaviour everywhere, a phone has no double press: a tap on a folder goes into it, and "Choose this folder" picks the one you are in. A repository or anything that is not a folder is picked by the tap.
  const walked = useRef(0);
  const press = (it: BrowseItem): void => {
    if (d.source !== "github" && it.isFolder) {
      // a double click is two presses: the second would land on a row of the folder just entered (a cached list). One walk per 300 ms (the second click of a double click lands on a different row, so the guard is on time alone).
      const now = Date.now();
      if (!walkAllowed(walked.current, now)) return;
      walked.current = now;
      setD((x) => walkInto(x, it));
      return;
    }
    setD((x) => pick(x, it));
  };

  const mount = (): void => {
    if (busy || !canMount(d)) return;
    setBusy(true);
    setError(null);
    void submitMount(data.call, d, accounts, data.space.everyoneGroupId).then((r) => {
      setBusy(false);
      if (r.ok)
        onMounted({
          mountId: r.mountId,
          folderId: r.folderId,
          runId: r.runId,
          name: r.name,
          ...(r.warning !== undefined ? { warning: r.warning } : {}),
        });
      else setError(r.error);
    });
  };

  // This computer: the system folder dialog, then the pick is mounted at once (live only), the same call onboarding makes. No dialog on the web or the phone, so the sheet says where to add one.
  const chooseLocal = async (): Promise<void> => {
    if (!invoke) {
      setError("Local folders are added from the Mac or PC app.");
      return;
    }
    if (busy) return;
    setError(null);
    let picked: string[];
    try {
      picked = await pickFolders(invoke);
    } catch {
      setError("Could not open the folder dialog.");
      return;
    }
    const path = picked[0];
    const deviceId = dataRef.current.accounts.local.deviceId;
    if (path === undefined) return;
    const target = d.into || dataRef.current.folders[0]?.id || "";
    if (!deviceId || !target) {
      setError("This computer is not ready to share folders yet. Try again in a moment.");
      return;
    }
    setBusy(true);
    try {
      const out = await mountLocalFolder(dataRef.current.call, path, { into: target, deviceId });
      setBusy(false);
      onMounted({ mountId: out.mountId, folderId: out.folderId, runId: "", name: baseName(path) });
    } catch (e) {
      setBusy(false);
      setError(mountError(e, "This computer"));
    }
  };

  const asked = useRef(false);
  useEffect(() => {
    if (!pickNow || asked.current) return;
    asked.current = true;
    void chooseLocal();
  }, [pickNow]);

  const choose = (id: SourceId): void => {
    if (id === "local") {
      void chooseLocal();
      return;
    }
    if (connecting !== null) return;
    const open = (): void => {
      setList({ status: "loading" });
      setD((x) => chooseSource(x, id));
    };
    if (accounts[accountKey(id)].connected) {
      open();
      return;
    }
    // Not connected: sign in right here, then go on to the folders without leaving the sheet.
    setError(null);
    setConnecting(id);
    void data.connect(id).then(
      (got) => {
        setConnecting(null);
        if (!got) return;
        accountsRef.current = { ...accountsRef.current, [accountKey(id)]: got };
        setFresh((f) => ({ ...f, [accountKey(id)]: got }));
        open();
      },
      () => {
        setConnecting(null);
        setError(`Could not connect ${sourceOf(id).name}. Try again.`);
      },
    );
  };

  const onKey = (e: { key: string; target?: { tagName?: string } }): boolean => {
    if (d.step === 1 && /^[1-5]$/.test(e.key)) {
      const s = SOURCES[Number(e.key) - 1];
      if (s) choose(s.id);
      return true;
    }
    return false;
  };

  const whoMenu = (e: unknown): void => {
    const { x, y } = anchorOf(e);
    const items: MenuEntry[] = [
      { label: "Only you", checked: d.who.mode === "me", onSelect: () => upd({ who: { mode: "me" } }) },
    ];
    if (data.space.everyoneGroupId)
      items.push({
        label: `Everyone in ${data.space.name}`,
        checked: d.who.mode === "everyone",
        onSelect: () => upd({ who: { mode: "everyone" } }),
      });
    if (data.people.length) items.push({ separator: true });
    for (const p of data.people)
      items.push({
        label: p.name,
        checked: d.who.mode === "people" && d.who.ids.includes(p.id),
        onSelect: () => upd({ who: togglePerson(d.who, p.id) }),
      });
    menu.show(items, x, y, "other");
  };
  const branchMenu = (e: unknown): void => {
    const { x, y } = anchorOf(e);
    menu.show(
      (branches ?? []).map(
        (b): MenuEntry => ({ label: b, checked: b === d.branch, onSelect: () => upd({ branch: b }) }),
      ),
      x,
      y,
      "other",
    );
  };
  const intoMenu = (e: unknown): void => {
    const { x, y } = anchorOf(e);
    const items: MenuEntry[] = [];
    for (const f of data.folders)
      items.push({ label: f.name, checked: f.id === d.into, onSelect: () => upd({ into: f.id }) });
    menu.show(items, x, y, "other");
  };

  let title = "Connect a folder";
  if (d.step >= 2 && source) title = source.name;
  if (d.step === 3 && d.picked && source) title = source.id === "github" ? d.picked.ref : d.picked.name;

  const actions: DialogAction[] =
    d.step === 2
      ? [
          { label: "Back", onPress: () => setD((x) => back(x)), testID: "mount-back" },
          ...(d.source !== "github" && d.path.length > (d.source === "onedrive" ? 1 : 0)
            ? [{ label: "Choose this folder", onPress: () => setD((x) => chooseHere(x)), testID: "mount-choose-here" }]
            : []),
          {
            label: "Next",
            primary: true,
            disabled: !canNext(d),
            onPress: () => setD((x) => next(x)),
            testID: "mount-next",
          },
        ]
      : d.step === 3
        ? [
            { label: "Back", onPress: () => setD((x) => back(x)), testID: "mount-back" },
            {
              label: busy ? "Mounting…" : "Mount",
              primary: true,
              disabled: busy || !canMount(d),
              onPress: mount,
              testID: "mount-go",
            },
          ]
        : [{ label: "Cancel", onPress: onClose, testID: "mount-cancel" }];
  return (
    <Sheet label={title} onClose={onClose} onKey={onKey} actions={actions} testID="mount-sheet">
      {d.step === 1 ? <SourceStep onChoose={choose} accounts={accounts} connecting={connecting} /> : null}
      {d.step === 2 && source ? (
        <PickStep
          d={d}
          list={list}
          mounted={mounted}
          onQuery={(q) => setD((x) => setQuery(x, q))}
          onPress={press}
          onInto={(it) => setD((x) => walkInto(x, it))}
          onCrumb={(i) => setD((x) => walkTo(x, x.source === "onedrive" && i > 0 ? i + 1 : i))}
          onMore={more}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      ) : null}
      {d.step === 3 && d.picked && source ? (
        <View testID="mount-options">
          <TextBox label="Name" first>
            <TextField
              value={d.name !== null ? d.name : defaultName(d)}
              onChange={(v) => upd({ name: v })}
              label="Name"
              onSubmit={mount}
              testID="mount-name"
            />
          </TextBox>
          <TextBox label="Who can see it">
            <MenuButton
              value={whoLabel(d.who, data.space.name, data.people)}
              label="Who can see it"
              onPress={whoMenu}
              testID="mount-who"
            />
          </TextBox>
          {source.id === "local" ? (
            <TextBox label="Copy">
              <Segmented
                label="Copy"
                testID="mount-copy"
                value={d.copy}
                onChange={(v) => upd({ copy: v })}
                options={[
                  { id: "live_only", label: "Live only" },
                  { id: "server_copy", label: "Synced copy" },
                ]}
              />
              <Text style={st.says} testID="mount-copy-says">
                {d.copy === "live_only"
                  ? "The files stay on this computer and are not uploaded."
                  : "Keeps a copy on the server for when this computer is off."}
              </Text>
            </TextBox>
          ) : null}
          {source.id === "github" ? (
            <TextBox label="Branch">
              {branches ? (
                <MenuButton
                  value={d.branch}
                  label="Branch"
                  leading={<Glyph name="branch" size={14} />}
                  onPress={branchMenu}
                  testID="mount-branch-menu"
                />
              ) : (
                <View style={st.branch}>
                  <Glyph name="branch" size={14} />
                  <TextField
                    value={d.branch}
                    onChange={(v) => upd({ branch: v })}
                    label="Branch"
                    onSubmit={mount}
                    testID="mount-branch"
                    width={150}
                  />
                </View>
              )}
            </TextBox>
          ) : null}
          <TextBox label="Into">
            <MenuButton
              value={data.folders.find((f) => f.id === d.into)?.name ?? "Choose a folder"}
              label="Into"
              onPress={intoMenu}
              testID="mount-into"
            />
          </TextBox>
        </View>
      ) : null}
      {error ? <ErrorLine text={error} /> : null}
      {menu.element}
    </Sheet>
  );
}

// ---------------------------------------------------------------- step 1

function SourceStep({
  onChoose,
  accounts,
  connecting,
}: {
  onChoose: (id: SourceId) => void;
  accounts: Accounts;
  connecting: SourceId | null;
}): ReactElement {
  const rows: ReactElement[] = [];
  for (const s of SOURCES) {
    const acc = accounts[accountKey(s.id)];
    rows.push(
      <Row
        key={s.id}
        id={`source:${s.id}`}
        title={s.name}
        note={acc.connected ? acc.label : "Not connected"}
        leading={
          <View style={st.markSlot}>
            <Mark kind={markKind(s.id)} size={24} />
          </View>
        }
        trailing={
          connecting === s.id ? (
            <Text style={st.meta}>Connecting</Text>
          ) : acc.connected ? (
            <Glyph name="chev" size={12} />
          ) : (
            <Text style={st.connect}>Connect</Text>
          )
        }
        onPress={() => onChoose(s.id)}
      />,
    );
  }
  return (
    <View testID="mount-sources" accessibilityRole="list">
      {rows}
    </View>
  );
}

// ---------------------------------------------------------------- step 2

interface PickProps {
  d: Draft;
  list: ListState;
  mounted: readonly MountRow[];
  onQuery(q: string): void;
  onPress(it: BrowseItem): void;
  onInto(it: BrowseItem): void;
  onCrumb(i: number): void;
  onMore(): void;
  onRetry(): void;
}

function PickStep({ d, list, mounted, onQuery, onPress, onInto, onCrumb, onMore, onRetry }: PickProps): ReactElement {
  const github = d.source === "github";
  const trail = crumbs(d);
  const crumbViews: ReactElement[] = [];
  for (let i = 0; i < trail.length; i++) {
    const name = trail[i] as string;
    crumbViews.push(
      <View key={`${i}:${name}`} style={st.crumbWrap}>
        {i > 0 ? <Glyph name="chev" size={9} /> : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={name}
          onPress={() => onCrumb(i)}
          testID={`crumb-${i}`}
          style={st.crumb}
        >
          <Text style={[st.crumbText, i === trail.length - 1 && st.crumbCur]}>{name}</Text>
        </Pressable>
      </View>,
    );
  }
  const browseRows: ReactElement[] = [];
  if (list.status === "ready") {
    for (const it of list.items)
      browseRows.push(
        <BrowseRow
          key={`${it.kind}:${it.ref}`}
          d={d}
          it={it}
          done={isMounted(it, mounted)}
          onPress={onPress}
          onInto={onInto}
        />,
      );
  }
  return (
    <View style={st.pick} testID="mount-pick">
      {github ? <SearchBox value={d.q} onChange={onQuery} /> : null}
      {trail.length ? (
        <View style={st.crumbs} role="navigation" aria-label="Path" testID="mount-crumbs">
          {crumbViews}
        </View>
      ) : null}
      <ScrollView style={st.listBox} keyboardShouldPersistTaps="handled" testID="mount-list">
        {list.status === "loading" ? <ListSkeleton /> : null}
        {list.status === "error" ? (
          <View style={st.none} testID="mount-list-error">
            <Text style={st.noneText}>Could not load that.</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Try again" onPress={onRetry} testID="mount-retry">
              <Text style={st.retry}>Try again</Text>
            </Pressable>
          </View>
        ) : null}
        {list.status === "ready" && list.items.length === 0 ? (
          <View style={st.none} testID="mount-list-empty">
            <Text style={st.noneText}>
              {github && d.q.trim()
                ? `No repositories match “${d.q.trim()}”`
                : github
                  ? "No repositories yet"
                  : d.q.trim()
                    ? `Nothing matches “${d.q.trim()}”`
                    : "Nothing in this folder"}
            </Text>
          </View>
        ) : null}
        {browseRows}
        {list.status === "ready" && list.next !== undefined ? (
          <Row id="mount-more" title="Show more" onPress={onMore} />
        ) : null}
      </ScrollView>
    </View>
  );
}

function BrowseRow({
  d,
  it,
  done,
  onPress,
  onInto,
}: {
  d: Draft;
  it: BrowseItem;
  done: boolean;
  onPress: (it: BrowseItem) => void;
  onInto: (it: BrowseItem) => void;
}): ReactElement {
  const github = d.source === "github";
  const on = d.picked !== null && d.picked.kind === it.kind && d.picked.ref === it.ref;
  const atRoot = d.path.length === 0;
  const meta = metaOf(it, done);
  const leading =
    github || (atRoot && d.source !== "local") ? (
      <Mark kind={github ? "github" : markKind(it.kind)} size={20} />
    ) : (
      <Glyph name="folder" size={18} />
    );
  const walkable = !github && it.isFolder;
  return (
    <View style={done ? st.dis : undefined} {...(done ? { pointerEvents: "none" as const } : {})}>
      <Row
        id={`browse:${it.kind}:${it.ref}`}
        title={it.name}
        selected={on}
        leading={<View style={st.markSlot}>{leading}</View>}
        trailing={
          <View style={st.trail}>
            {meta ? (
              <Text numberOfLines={1} style={st.meta}>
                {meta}
              </Text>
            ) : null}
            {on ? <Glyph name="check" size={14} color="var(--accent)" width={1.6} /> : null}
            {walkable ? (
              <IconButton
                glyph="chev"
                label={`Open ${it.name}`}
                onPress={() => onInto(it)}
                testID={`browse-into-${it.ref}`}
              />
            ) : null}
          </View>
        }
        onPress={() => onPress(it)}
      />
    </View>
  );
}

function ListSkeleton(): ReactElement {
  const rows: ReactElement[] = [];
  for (let i = 0; i < 4; i++)
    rows.push(
      <View key={i} style={st.skRow}>
        <View style={st.skMark} />
        <View style={[st.skBar, { width: `${48 - i * 7}%` }]} />
      </View>,
    );
  return (
    <View testID="mount-list-loading" accessibilityLabel="Loading" accessibilityRole="progressbar">
      {rows}
    </View>
  );
}

function SearchBox({ value, onChange }: { value: string; onChange: (v: string) => void }): ReactElement {
  const [focus, setFocus] = useState(false);
  return (
    <View style={[st.search, focus && st.searchFocus]}>
      <Glyph name="search" size={14} />
      <TextInput
        value={value}
        onChangeText={onChange}
        onFocus={() => setFocus(true)}
        onBlur={() => setFocus(false)}
        accessibilityLabel="Search repositories"
        placeholder="Search repositories"
        placeholderTextColor="var(--ink-4)"
        autoFocus
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        testID="mount-search"
        style={st.searchInput}
      />
    </View>
  );
}

const sx = (o: Record<string, unknown>) => o as never;

const st = StyleSheet.create({
  pick: { gap: 8 },
  markSlot: { width: 28, alignItems: "flex-start", justifyContent: "center" },
  trail: { flexDirection: "row", alignItems: "center", gap: 8 },
  meta: { fontSize: 12, color: "var(--ink-3)" as string },
  says: { fontSize: 12, color: "var(--ink-3)" as string, marginTop: 6 },
  connect: { fontSize: 12.5, fontWeight: "500", color: "var(--accent)" as string },
  branch: { flexDirection: "row", alignItems: "center", gap: 8 },
  crumbs: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 2 },
  crumbWrap: { flexDirection: "row", alignItems: "center", gap: 2 },
  crumb: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },
  crumbText: { fontSize: 12.5, color: "var(--ink-3)" as string },
  crumbCur: { color: "var(--ink)" as string, fontWeight: "500" },
  listBox: { maxHeight: 340, minHeight: 112 },
  dis: { opacity: 0.5 },
  none: { padding: 18, alignItems: "center", gap: 8 },
  noneText: { fontSize: 13, color: "var(--ink-3)" as string, textAlign: "center" },
  retry: { fontSize: 13, color: "var(--ink-3)" as string, textAlign: "center", fontWeight: "600" },
  skRow: { height: 28, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 8 },
  skMark: { width: 20, height: 20, borderRadius: 5, backgroundColor: "var(--hover)" as string },
  skBar: { height: 10, borderRadius: 5, backgroundColor: "var(--hover)" as string },
  search: sx({
    height: 34,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 11,
    borderRadius: 8,
    backgroundColor: "var(--field)",
    boxShadow: "inset 0 0 0 1px var(--field-line)",
  }),
  searchFocus: sx({ boxShadow: "inset 0 0 0 1px var(--accent-line), 0 0 0 3px var(--accent-wash)" }),
  searchInput: sx({ flex: 1, minWidth: 0, height: 34, color: "var(--ink)", fontSize: 13.5, outlineStyle: "none" }),
});
