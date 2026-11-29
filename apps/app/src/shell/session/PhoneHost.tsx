// The production shell under the phone breakpoint (spec 3.11): the five bottom tabs and one history from mobile/shell, over the same session as the desktop shell. A tab's first screen is
// the place itself; opening an item (a chat, a record, a file) puts it on top and Back returns to where you came from. The places are the same modules the desktop draws; the ones that
// have a list and a detail (Chats) draw one at a time under their compact width. Automations and the Console are not on the phone (owner ruling, 3 Nov): a link to either draws the
// Chat-about-it line, whose action opens an Ask with the assistant about that item.
import { PhoneNotices } from "../noticeslot/PhoneNotices.tsx";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { ReactElement, ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { Row } from "../../../../../ui/src/Row/index.tsx";
import { useResume } from "../../onboarding/ResumeChip.tsx";
import { DesktopOnly, InstallRow, MobileShell, YouScreen, canBack, current } from "../../mobile/shell/index.ts";
import type { Entry, MobileNav, NavState } from "../../mobile/shell/index.ts";
import { Icon } from "../../mobile/shell/icons.tsx";
import { registerPhoneBack } from "./phone-back.ts";
import type { LiveQuery, QueryState } from "../../../../../client/src/index.ts";
import type { CapMap } from "../../../../../generated/types.ts";
import type { PlaceHash } from "../hash/context.tsx";
import type { PlaceId } from "../rail/kits.ts";
import { PlaceHost } from "./PlaceHost.tsx";
import {
  chatAboutOf,
  desktopLine,
  desktopOnly,
  entryFor,
  headerBack,
  isAskEntry,
  ownsHeaderScreen,
  phoneStart,
  placeOf,
  subjectEntry,
} from "./mobile-map.ts";
import { openAsk } from "../providers/ask.ts";
import { othersNeedingYou } from "../spaces/model.ts";
import { threadsNote } from "../../places/chats/mounts/threads-model.ts";
import type { RealSession } from "./session.ts";

const NEVER: LiveQuery<never> = { subscribe: () => () => undefined, getSnapshot: () => ({ status: "loading" }) };
function useLive<T>(q: LiveQuery<T> | null): QueryState<T> {
  const live = (q ?? NEVER) as LiveQuery<T>;
  return useSyncExternalStore(live.subscribe, live.getSnapshot, live.getSnapshot);
}

/** The You list's second card: the same card as the one YouScreen draws (raised, one line, rounded, the rows inset), so every row of the page looks alike. */
const youCard = {
  marginHorizontal: 12,
  marginTop: 12,
  borderRadius: 12,
  backgroundColor: "var(--raised)" as string,
  borderWidth: 1,
  borderColor: "var(--line)" as string,
  overflow: "hidden" as const,
  padding: 4,
};
const chev = <Icon name="chev" size={14} color="var(--ink-4)" />;

function You({
  session,
  nav,
  onSignOut,
  onAddSpace,
  onSwitchSpace,
}: {
  session: RealSession;
  nav: MobileNav;
  onSignOut(): void;
  onAddSpace?: () => void;
  onSwitchSpace?: (id: string) => void;
}): ReactElement {
  const work = useLive(session.hooks.capQuery<CapMap["tasks.my_work"]["out"]>("tasks.my_work", {}));
  const stars = useLive(session.hooks.capQuery<CapMap["stars.list"]["out"]>("stars.list", {}));
  const resume = useResume();
  // the replies I follow: how many are new (the Replies row, on the phone)
  const recent = useLive(session.hooks.capQuery<CapMap["chat.recent"]["out"]>("chat.recent", { filter: "all" }));
  const threadsNew = recent.status === "ready" ? (recent.data.threadsUnread ?? 0) : 0;
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 16 }} testID="you-scroll">
      <YouScreen
        nav={nav}
        data={{
          name: session.me.name,
          space: session.def.name,
          workOpen: work.status === "ready" ? work.data.tasks.length : 0,
          starred: stars.status === "ready" ? stars.data.stars.length : 0,
        }}
      />
      <InstallRow />
      {/* the rest of the You list is one card with the same rows as the card above it: a row to open ends in a chevron, a row that acts (Sign out) does not */}
      <View style={youCard} testID="you-more">
        <Row
          id="you-replies"
          title="Replies"
          note={threadsNote(threadsNew)}
          emphasis={threadsNew > 0}
          trailing={chev}
          onPress={() => nav.open(entryFor("inbox", "screen=inbox.replies"))}
        />
        {resume ? (
          <Row
            id="you-finish-setup"
            title="Finish setup"
            note={`${resume.done} of ${resume.total} done`}
            trailing={chev}
            onPress={resume.open}
          />
        ) : null}
        <Row
          id="you-vault"
          title="Vault"
          note="Keys, logins and cards"
          trailing={chev}
          onPress={() => nav.open(entryFor("vault", ""))}
        />
        {session.runtime.space.kind === "team" ? (
          <Row
            id="you-apps"
            title="Apps"
            note="Sites, forms and templates"
            trailing={chev}
            onPress={() => nav.open(entryFor("apps", ""))}
          />
        ) : null}
        {onSwitchSpace
          ? session.runtime.knownSpaces
              ?.filter((space) => space.spaceId !== session.def.spaceId)
              .map((space) => (
                <Row
                  key={space.spaceId}
                  id={"you-switch-" + space.spaceId}
                  title={space.name}
                  note={space.kind === "personal" ? "Personal Space" : "Team Space"}
                  trailing={chev}
                  onPress={() => onSwitchSpace(space.spaceId)}
                />
              ))
          : null}
        {onAddSpace ? (
          <Row
            id="you-add-space"
            title="Add a Space"
            note="Create or join another Space"
            trailing={chev}
            onPress={onAddSpace}
          />
        ) : null}
        <Row id="you-sign-out" title="Sign out" note={`Of ${session.def.name} on this device`} onPress={onSignOut} />
      </View>
    </ScrollView>
  );
}

export interface PhoneHostProps {
  session: RealSession | null;
  location?: { place: PlaceId; hash: string };
  /** What waits on you: the badge on the Chats tab. */
  needsYou: number;
  /** The shell's one door for opening a place and hash (rt.open): the host hands it the function that moves the phone's history. */
  registerGo(go: ((place: PlaceId, hash: string) => void) | null): void;
  /** Sign out of this Space on this device: lock the key on this computer, end the session, return to sign-in. */
  onSignOut(): void;
  onAddSpace?: () => void;
  onSwitchSpace?: (id: string) => void;
}

export function PhoneHost({
  session,
  location,
  needsYou,
  registerGo,
  onSignOut,
  onAddSpace,
  onSwitchSpace,
}: PhoneHostProps): ReactElement {
  const navRef = useRef<MobileNav | null>(null);
  const stateRef = useRef<NavState | null>(null);
  // the browser's Back on the phone pops the phone's own stack, then goes to the first screen (phone-back.ts)
  useEffect(
    () =>
      registerPhoneBack(() => {
        const nav = navRef.current;
        const s = stateRef.current;
        if (!nav || !s) return false;
        if (canBack(s)) {
          nav.back();
          return true;
        }
        if (current(s).tab !== "chats") {
          nav.selectTab("chats");
          return true;
        }
        return false;
      }),
    [],
  );

  const go = useCallback((place: PlaceId, hash: string): void => {
    const nav = navRef.current;
    const e = entryFor(place, hash);
    if (!nav) return;
    if (e.screen === e.tab) nav.selectTab(e.tab);
    else nav.open(e);
  }, []);
  useEffect(() => {
    registerGo(go);
    return () => registerGo(null);
  }, [go, registerGo]);
  // the first screen comes from where the shell starts; after that a link (the address, Back in a browser, a notification) moves the hub and the phone follows it
  const start = useRef(phoneStart(location?.place ?? "chats", location?.hash ?? ""));
  const seen = useRef(`${location?.place ?? ""}#${location?.hash ?? ""}`);
  useEffect(() => {
    if (!location) return;
    const now = `${location.place}#${location.hash}`;
    if (now === seen.current) return;
    seen.current = now;
    go(location.place, location.hash);
  }, [go, location?.place, location?.hash]); // eslint-disable-line react-hooks/exhaustive-deps

  const render = (e: Entry, nav: MobileNav): ReactNode => {
    navRef.current = nav;
    if (e.screen === "you")
      return session ? (
        <You
          session={session}
          nav={nav}
          onSignOut={onSignOut}
          {...(onSwitchSpace ? { onSwitchSpace } : {})}
          {...(onAddSpace ? { onAddSpace } : {})}
        />
      ) : null;
    const away = desktopOnly(e);
    if (away) {
      const rt = session?.runtime;
      return (
        <DesktopOnly
          line={desktopLine(away.place)}
          {...(rt ? { onChat: () => openAsk(rt, "assistant", chatAboutOf(away.place, away.hash)) } : {})}
        />
      );
    }
    const where = placeOf(e);
    if (!where) return null;
    const opened: PlaceHash["opened"] = (t) => {
      const sub = t.subject;
      if (!sub) return;
      // an Ask link that found its thread: the thread takes the link's place, so Back returns to where the Ask was opened from
      if (isAskEntry(e)) nav.replace(subjectEntry(e.tab, sub));
      else nav.open(subjectEntry(e.tab, sub));
    };
    return <PlaceHost place={where.place} runtime={session?.runtime ?? null} hash={where.hash} opened={opened} />;
  };
  // another Space needing you is a dot on the You tab, where the Space switcher is
  const youDot = session ? othersNeedingYou(session.runtime.knownSpaces ?? [], session.def.spaceId).length > 0 : false;
  return (
    <MobileShell
      {...(start.current.initialEntry ? { initialEntry: start.current.initialEntry } : {})}
      renderScreen={render}
      onNav={(s) => {
        stateRef.current = s;
      }}
      needsYou={needsYou}
      initialTab={start.current.initialTab}
      ownsHeader={(entry) => ownsHeaderScreen(entry.screen, placeOf(entry)?.hash)}
      headerBack={headerBack}
      youDot={youDot}
      notices={<PhoneNotices />}
    />
  );
}
