// The Settings place: You, and under the Space's own name what applies to everyone here, with one search (Cmd-F) over all of it. Changes save as they are made. The Console's pages open
// inside a Space page, with a way back. On a phone the page list and a page are two screens with a back arrow.
import { openIn, takeOpenHow } from "../../shell/tabs/open-how.ts";
import { useMobileBack } from "../../mobile/shell/back.ts";
import { useOpenRowMenu } from "../../shell/tabs/row-menu.tsx";
import { ResizableColumn } from "../../../../../ui/src/SidePane/resize.tsx";
import { SidebarContent, useInSidebarSlot, useOptionalSidebarSlot } from "../../shell/sidebar/index.ts";
import { portalInto } from "../../shell/sidebar/portal.ts";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { subscribeUpdates, updateState, updateWaiting } from "../../startup/update/store.ts";
import type { ReactElement } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { Row } from "../../../../../ui/src/Row/index.tsx";
import type { CapMap } from "../../../../../generated/types.ts";
import { PAGE, useIsPersonal, useSettingsData } from "./data.tsx";
import { useLoad } from "../../load/useLoad.ts";
import { Loadable } from "../../../../../ui/src/States/Loadable.tsx";
import { PAGES, PAGE_SUB, homeOf, pageByKey, searchRows, spacePagesFor } from "./model.ts";
import type { Hit, PageKey, SettingRow, SpacePage } from "./model.ts";
import { ComputerPage, SignInPage } from "./pages-b.tsx";
import { AppearancePage } from "./Appearance.tsx";
import { AboutVyre } from "./DesktopUpdate.tsx";
import { SignInApps } from "./SignInApps.tsx";
import { OutsideAgents } from "./OutsideAgents.tsx";
import { AiPage, ConnectedPage, NotesSettingsPage, NotificationsPage, ProfilePage } from "./pages-a.tsx";
import { GithubPage } from "./GithubPage.tsx";
import { MovedPage } from "./MovedPage.tsx";
import { MemoryPage } from "./AboutYou.tsx";
import { SkillsPage } from "../../skills/SkillsView.tsx";
import { openAskPane } from "../../shell/ask/pane.ts";
import { SpacePageBody, useSpaceRows } from "./SpacePages.tsx";
import { SavedBar, SavedProvider } from "./saved.tsx";
import { AskedAccount } from "./asked-account.ts";
import { Glyph, GoToPage, IconBox, Mark, pointer, webOnly } from "./ui.tsx";
import type { KeyEventLike } from "./ui.tsx";
import { belowPhone } from "../../../../../ui/src/SidePane/layout.ts";

type ListOut = CapMap["settings.list"]["out"];

export interface SettingsProps {
  initialPage?: PageKey;
  /** An AI account a link named: Your AI scrolls to it and starts its sign-in. */
  initialAccount?: string;
  initialQuery?: string;
  /** Phone: start on the page list. */
  initialView?: "nav" | "page";
  /** A row to point at, as if the search had just opened it. */
  initialFound?: string | null;
  /** The window width, when the shell knows it before the first layout (and for the tests, which render without a window). */
  width?: number;
}

export function SettingsPlace(props: SettingsProps): ReactElement {
  return (
    <SavedProvider>
      <SettingsBody {...props} />
    </SavedProvider>
  );
}

function SettingsBody(props: SettingsProps): ReactElement {
  const { initialAccount, initialPage = "profile", initialQuery = "", initialFound = null, width: given } = props;
  const data = useSettingsData();
  const measured = useWindowDimensions().width;
  const phone = belowPhone(given ?? measured);
  // a phone opens on the list of pages; a link that names a page, an account or a search opens that page (Back then goes list, then out). A width not measured yet (0) is no phone.
  const initialView =
    props.initialView ??
    (phone &&
    (given ?? measured) > 0 &&
    props.initialPage === undefined &&
    initialAccount === undefined &&
    initialQuery === ""
      ? "nav"
      : "page");
  const inSlot = useInSidebarSlot();
  const [page, setPageRaw] = useState<PageKey>(homeOf(initialPage));
  const setPage = (k: PageKey): void => setPageRaw(homeOf(k));
  const [view, setView] = useState<"nav" | "page">(initialView);
  const [q, setQ] = useState(initialQuery);
  const [found, setFound] = useState<string | null>(initialFound);
  const [cursor, setCursor] = useState(0);
  const search = useRef<{ focus?: () => void } | null>(null);
  const list = useLoad<ListOut>({ screen: [PAGE, "rows", {}] });
  const rows: readonly SettingRow[] = list.state === "ready" ? list.data.rows : [];
  const personal = useIsPersonal();
  const spaceRows = useSpaceRows(personal);
  const hits = useMemo(() => searchRows(rows, q, { personal }), [rows, q, personal]);
  const spacePages = spacePagesFor(personal);
  const def = pageByKey(page);
  // a newer Vyre waiting to install (the toggle is off, or the start did not hear in time): About says so, and the rail has its dot
  const update = updateWaiting(useSyncExternalStore(subscribeUpdates, updateState, updateState));

  useEffect(() => {
    const doc = (
      globalThis as {
        document?: {
          addEventListener(t: string, f: (e: KeyboardEvent) => void): void;
          removeEventListener(t: string, f: (e: KeyboardEvent) => void): void;
        };
      }
    ).document;
    if (!doc) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setView("nav");
        search.current?.focus?.();
      }
    };
    doc.addEventListener("keydown", onKey);
    return () => doc.removeEventListener("keydown", onKey);
  }, []);
  // the row the search found is brought into view
  useEffect(() => {
    if (!found) return undefined;
    const doc = (
      globalThis as { document?: { querySelector(s: string): { scrollIntoView?: (o: unknown) => void } | null } }
    ).document;
    const t = setTimeout(
      () =>
        (
          doc?.querySelector(`[data-sid="${found}"]`) ?? doc?.querySelector(`[data-sid^="${found}."]`)
        )?.scrollIntoView?.({ block: "center" }),
      60,
    );
    return () => clearTimeout(t);
  }, [found, page]);

  const rowMenu = useOpenRowMenu();
  const leave = useMobileBack();
  const open = (key: PageKey, row: string | null = null): void => {
    // Cmd-press or the middle button on a page of the list: that page opens as a tab beside this one (tabs/open-rule.ts)
    const how = takeOpenHow();
    if (how !== "here" && data.openPageTab && row === null) {
      const tab = data.openPageTab;
      openIn(how, () => tab(key));
      return;
    }
    setPage(key);
    setFound(row);
    setView("page");
    if (row) setQ("");
  };
  const openHit = (h: Hit): void => {
    open(h.page, h.key);
  };
  const onSearchKey = (e: KeyEventLike): void => {
    if (e.key === "Escape") {
      setQ("");
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault?.();
      setCursor((c) => Math.min(hits.length - 1, c + 1));
    }
    if (e.key === "ArrowUp") {
      e.preventDefault?.();
      setCursor((c) => Math.max(0, c - 1));
    }
    if (e.key === "Enter") {
      const h = hits[cursor];
      if (h) {
        e.preventDefault?.();
        openHit(h);
      }
    }
  };

  const pageRows: ReactElement[] = [];
  const spaceTitle = data.space.name;
  pageRows.push(
    <View key="g-you" style={n.groupHead}>
      <Text accessibilityRole="header" style={n.groupTitle}>
        You
      </Text>
    </View>,
  );
  for (const p of PAGES)
    if (p.group === "you" && p.hidden !== true)
      pageRows.push(
        <View
          key={p.key}
          {...rowMenu.on({
            label: p.title,
            open: () => open(p.key),
            ...(data.openPageTab ? { openTab: () => open(p.key) } : {}),
          })}
        >
          <Row
            id={`page-${p.key}`}
            title={p.title}
            {...(p.key === "computer" && update ? { note: "Update available" } : {})}
            selected={!q.trim() && page === p.key}
            leading={<IconBox name={p.icon} />}
            onPress={() => open(p.key)}
          />
        </View>,
      );
  if (spacePages.length > 0) {
    pageRows.push(
      <View key="g-space" style={n.groupHead} testID="space-group">
        <Mark name={spaceTitle} size={16} />
        <Text accessibilityRole="header" style={n.groupTitle}>
          {spaceTitle}
        </Text>
      </View>,
    );
    for (const key of spacePages) {
      const p = pageByKey(key);
      pageRows.push(
        <View
          key={p.key}
          {...rowMenu.on({
            label: p.title,
            open: () => open(p.key),
            ...(data.openPageTab ? { openTab: () => open(p.key) } : {}),
          })}
        >
          <Row
            id={`page-${p.key}`}
            title={p.title}
            selected={!q.trim() && page === p.key}
            leading={<IconBox name={p.icon} />}
            onPress={() => open(p.key)}
          />
        </View>,
      );
    }
  }
  if (data.openCompany)
    pageRows.push(
      <View key="g-company" style={n.groupGap} />,
      <Row
        key="company"
        id="open-company"
        title="Connect your company"
        note="Google Workspace or Microsoft 365"
        leading={<IconBox name="link" />}
        onPress={data.openCompany}
      />,
    );
  if (data.openConsole)
    pageRows.push(
      <View key="g-console" style={n.groupGap} />,
      <Row
        key="console"
        id="open-console"
        title="Console"
        note="Running this Space"
        leading={<IconBox name="grid" />}
        onPress={data.openConsole}
      />,
    );
  const searching = q.trim().length > 0;
  const hitRows: ReactElement[] = [];
  hits.forEach((h: Hit, i) =>
    hitRows.push(
      <Row
        key={h.key}
        id={`hit-${h.key}`}
        title={h.title}
        {...(h.sub ? { note: h.sub } : {})}
        selected={i === cursor}
        leading={<IconBox name={pageByKey(h.page).icon} />}
        trailing={
          <View style={n.hitPage}>
            <Text style={n.hitPageText}>{pageByKey(h.page).title}</Text>
            <Glyph name="chevR" size={12} color="var(--ink-3)" />
          </View>
        }
        onPress={() => openHit(h)}
      />,
    ),
  );
  const searchPage = (
    <View testID="search-results" accessibilityLabel="Search results">
      {hits.length > 0 ? (
        <>
          <Text
            accessibilityRole="header"
            style={n.count}
            testID="search-count"
          >{`${hits.length} ${hits.length === 1 ? "setting" : "settings"}`}</Text>
          <View style={n.hitCard}>{hitRows}</View>
        </>
      ) : (
        <Text style={n.none} testID="search-none">{`Nothing matches "${q.trim()}"`}</Text>
      )}
    </View>
  );

  const slotApi = useOptionalSidebarSlot();
  const inColumn = inSlot && !phone;
  const otherNeeds = data.spaces.some((sp) => !sp.current && sp.needsYou > 0);
  const nav = (
    <View style={[n.nav, phone && { width: "100%" as unknown as number }]} testID="settings-nav">
      {inColumn ? (
        // the column's own head carries the title; this dot goes in its buttons' spot
        otherNeeds ? (
          portalInto(slotApi?.actionsOutlet, <View style={n.dot} accessibilityLabel="Another Space needs you" />)
        ) : null
      ) : (
        <View style={n.top}>
          {phone && leave ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back"
              testID="settings-leave"
              onPress={leave}
              style={[n.back, pointer]}
            >
              <View style={{ transform: [{ rotate: "90deg" }] }}>
                <Glyph name="chevD" size={14} color="var(--ink-2)" />
              </View>
            </Pressable>
          ) : null}
          <Text numberOfLines={1} accessibilityRole="header" style={n.space}>
            Settings
          </Text>
          {otherNeeds ? <View style={n.dot} accessibilityLabel="Another Space needs you" /> : null}
        </View>
      )}
      <View style={n.searchWrap}>
        <View style={n.search}>
          <Glyph name="search" size={14} color="var(--ink-3)" />
          <TextInput
            ref={(r) => {
              search.current = r as unknown as { focus?: () => void } | null;
            }}
            accessibilityLabel="Search settings"
            testID="settings-search"
            value={q}
            onChangeText={(t) => {
              setQ(t);
              setCursor(0);
            }}
            placeholder="Search settings"
            placeholderTextColor="var(--ink-3)"
            onKeyPress={onSearchKey as never}
            style={n.searchInput}
          />
          {q ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear the search"
              onPress={() => setQ("")}
              style={pointer}
            >
              <Glyph name="x" size={12} color="var(--ink-3)" />
            </Pressable>
          ) : phone ? null : (
            <Text style={n.hint}>Cmd F</Text>
          )}
        </View>
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={n.scroll} keyboardShouldPersistTaps="handled">
        {phone && searching ? searchPage : pageRows}
      </ScrollView>
      {rowMenu.element}
    </View>
  );

  const body = ((): ReactElement => {
    switch (page) {
      case "profile":
        return (
          <>
            <ProfilePage rows={rows} found={found} />
            <MemoryPage found={found} />
          </>
        );
      case "notifications":
        return <NotificationsPage rows={rows} found={found} />;
      case "appearance":
        return <AppearancePage rows={rows} found={found} />;
      case "ai":
        return (
          <AskedAccount.Provider value={initialAccount ?? null}>
            <AiPage rows={rows} found={found} />
            <NotesSettingsPage rows={rows} found={found} />
            <SkillsPage
              call={data.call}
              mode="settings"
              ask={(first) =>
                openAskPane({ thing: { kind: "settings", id: "skills", title: "Skills" }, first }, "settings")
              }
            />
          </AskedAccount.Provider>
        );
      case "github":
        return <GithubPage />;
      case "connected":
        return <MovedPage kind="vault" />;
      case "mail":
        return <MovedPage kind="inbox" />;
      case "signin":
        return (
          <>
            <SignInPage />
            <SignInApps />
          </>
        );
      case "outside":
        return <OutsideAgents />;
      case "computer":
        return (
          <>
            <ComputerPage />
            <AboutVyre />
          </>
        );
      default:
        return (
          <SpacePageBody
            page={page as SpacePage}
            rows={spaceRows.rows}
            reload={spaceRows.reload}
            found={found}
            personal
          />
        );
    }
  })();

  const main = (
    <View
      style={n.main}
      testID={searching ? "page-search" : `page-${page}`}
      accessibilityLabel={searching ? "Search" : def.title}
    >
      <View style={n.head}>
        {phone ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Settings"
            testID="back"
            onPress={() => setView("nav")}
            style={[n.back, pointer]}
          >
            <View style={{ transform: [{ rotate: "90deg" }] }}>
              <Glyph name="chevD" size={14} color="var(--ink-2)" />
            </View>
          </Pressable>
        ) : null}
        <Text accessibilityRole="header" aria-level={1} style={n.title}>
          {searching ? "Search" : def.title}
        </Text>
        {!searching && !phone && PAGE_SUB[page] ? (
          <Text numberOfLines={1} testID="page-sub" style={n.sub}>
            {PAGE_SUB[page]}
          </Text>
        ) : null}
        <View style={{ flex: 1 }} />
        {data.ask && !searching ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Ask Vyre about ${def.title}`}
            testID="settings-ask"
            onPress={() => data.ask?.({ key: page, title: def.title })}
            style={({ hovered }: { hovered?: boolean }) => [n.ask, pointer, hovered === true && n.askOver]}
          >
            <Glyph name="spark" size={14} color="var(--ink-2)" />
            <Text style={n.askText}>Ask</Text>
          </Pressable>
        ) : null}
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={n.content}>
        <View style={n.column}>
          {!searching && phone && PAGE_SUB[page] ? (
            <Text testID="page-sub" style={n.subPhone}>
              {PAGE_SUB[page]}
            </Text>
          ) : null}
          <SavedBar />
          {/* a search reads the rows too: while they are missing or failed, say so instead of "Nothing matches" */}
          <Loadable load={list} what="settings">
            {() => (searching ? searchPage : body)}
          </Loadable>
        </View>
      </ScrollView>
    </View>
  );
  return (
    <GoToPage.Provider value={(k) => open(k as PageKey)}>
      <View style={n.frame} testID="settings-place">
        {phone ? (
          view === "nav" || searching ? (
            nav
          ) : (
            main
          )
        ) : (
          <>
            {inSlot ? (
              // inside the app the list is drawn in the shell's one sidebar column: the same place and width as every other place's list (team/v1/TABS-2026-11-15.md)
              <SidebarContent title="Settings" noSearch>
                {() => (
                  <View style={n.navSlot} testID="settings-nav-col">
                    {nav}
                  </View>
                )}
              </SidebarContent>
            ) : (
              <ResizableColumn
                paneKey="place-sidebar"
                defaultWidth={244}
                grow="right"
                min={200}
                maxFraction={0.5}
                maxWidth={380}
                style={n.navCol as never}
                testID="settings-nav-col"
              >
                {nav}
              </ResizableColumn>
            )}
            {main}
          </>
        )}
      </View>
    </GoToPage.Provider>
  );
}

const n = StyleSheet.create({
  frame: { flex: 1, flexDirection: "row", backgroundColor: "var(--win)" as string },
  nav: { flex: 1, minHeight: 0, backgroundColor: "var(--side)" as string },
  navCol: { minHeight: 0 },
  navSlot: { flex: 1, minHeight: 0 },
  top: { height: 52, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16 },
  space: { fontSize: 14, fontWeight: "600", color: "var(--ink)" as string, flexShrink: 1 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: "var(--accent)" as string },
  searchWrap: { paddingHorizontal: 10, paddingBottom: 10 },
  search: {
    height: 34,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    borderRadius: 9,
    backgroundColor: "var(--hover)" as string,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5,
    color: "var(--ink)" as string,
    ...({ outlineStyle: "none", outlineWidth: 0 } as object),
  },
  hint: { fontSize: 11.5, color: "var(--ink-4)" as string },
  scroll: { paddingHorizontal: 8, paddingBottom: 24 },
  /** the break before a lone row under the pages (no title to hold): one short gap, not a header's height */
  groupGap: { height: 10 },
  groupHead: { flexDirection: "row", alignItems: "center", gap: 7, height: 30, paddingHorizontal: 8, marginTop: 8 },
  groupTitle: { fontSize: 12, fontWeight: "600", color: "var(--ink-3)" as string },
  count: {
    fontSize: 12.5,
    fontWeight: "600",
    color: "var(--ink-2)" as string,
    marginTop: 14,
    marginBottom: 8,
    paddingHorizontal: 2,
  },
  hitCard: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "var(--line)" as string,
    backgroundColor: "var(--raised)" as string,
    overflow: "hidden",
  },
  hitPage: { flexDirection: "row", alignItems: "center", gap: 4 },
  hitPageText: { fontSize: 12.5, color: "var(--ink-3)" as string },
  none: { fontSize: 13, color: "var(--ink-3)" as string, padding: 14 },
  main: { flex: 1, minWidth: 0 },
  head: {
    height: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 18,
    borderBottomWidth: 1,
    borderBottomColor: "var(--line)" as string,
  },
  back: { width: 28, height: 28, alignItems: "center", justifyContent: "center", borderRadius: 7 },
  title: { fontSize: 14.5, fontWeight: "600", color: "var(--ink)" as string },
  sub: { flexShrink: 1, fontSize: 12, color: "var(--ink-3)" as string },
  subPhone: { fontSize: 12.5, lineHeight: 17, color: "var(--ink-3)" as string, marginBottom: 10 },
  ask: { height: 28, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 8, borderRadius: 7 },
  askOver: { backgroundColor: "var(--hover)" as string },
  askText: { fontSize: 12.5, fontWeight: "500", color: "var(--ink-2)" as string },
  content: { paddingTop: 6, paddingBottom: 24, paddingHorizontal: 20, alignItems: "center" },
  column: { width: "100%", maxWidth: 684 },
});
