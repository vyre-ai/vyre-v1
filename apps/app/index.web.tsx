// Web entry. The static export still renders every page through expo-router (app/), but the browser hydrates the app root directly: the app keeps its address with
// window.history (UrlSync) and uses no router at run time, and mounting expo-router's navigation container, linking and route tree evaluated some four hundred modules
// between DOMContentLoaded and the first usable frame (phone cold start, 4x CPU). The two Suspense boundaries and the flex view stand where expo-router's navigation
// container, safe-area provider and route put them, so the exported markup hydrates unchanged.
import "@expo/metro-runtime";
import { Suspense, startTransition } from "react";
import type { ReactElement } from "react";
import { StyleSheet, View } from "react-native";
import registerRootComponent from "expo/build/launch/registerRootComponent";
import { AppRoot } from "./src/startup/AppRoot.tsx";
import { webUiStateStore } from "./src/startup/persisted.ts";
import { resolveLastPlace } from "./src/startup/places.ts";
import { frontAddress } from "./src/v2/front.ts";
import { settleNewLook } from "./src/v2/NewLook.tsx";
import { keepWindowFocus } from "../../ui/src/v2/window-focus.ts";
import { guardFileDrops } from "../../ui/src/FileDrop/index.tsx";
// Mermaid diagrams and KaTeX math in chat replies: each library is loaded the first time a reply holds one (ui/src/stream/enable-diagrams.ts, enable-math.ts)
import "../../ui/src/stream/enable-diagrams.ts";
import "../../ui/src/stream/enable-math.ts";

// Files dropped where no field takes them do nothing, rather than the window opening the file in place of the app (the Mac app's web view does that too).
guardFileDrops();
// A window in front of everything keeps the keyboard while it is open and gives it back when it closes, in the old screens and the new.
keepWindowFocus();

// Vyre 2.0 is the front (src/v2/front.ts). The root draws the same frame for every address, so the address is settled before the first render.
const loc = (globalThis as { location?: { pathname: string; search: string; hash: string } }).location;
const hist = (
  globalThis as { history?: { state: unknown; replaceState(state: unknown, title: string, url: string): void } }
).history;
settleNewLook(webUiStateStore().read().lastPlace, (globalThis as { localStorage?: Parameters<typeof settleNewLook>[1] }).localStorage);
if (loc && hist) {
  const front = frontAddress(loc);
  if (front !== null) hist.replaceState(hist.state, "", front);
  // "/?old" opens the last place of the old screens
  else if (loc.pathname === "/")
    hist.replaceState(hist.state, "", `/${resolveLastPlace(webUiStateStore().read().lastPlace)}${loc.search}${loc.hash}`);
}

const styles = StyleSheet.create({ container: { flex: 1 } });

function Root(): ReactElement {
  return (
    <Suspense fallback={null}>
      <View style={styles.container}>
        <Suspense fallback={null}>
          <AppRoot />
        </Suspense>
      </View>
    </Suspense>
  );
}

startTransition(() => registerRootComponent(Root));
