// The one live page the Work surface shows, with its address row: a tab's page is opened when it comes in front and closed when another takes its place.
import { createAddress } from "./address.ts";
import type { AddressRow } from "./address.ts";
import { createLiveView } from "./liveview.ts";
import type { LiveHandle } from "./liveview.ts";
import type { RealTabs } from "./tabs.ts";
import type { StreamHandle, StreamHandlers } from "../surface.ts";
import type { Clock } from "../clock.ts";

export interface LiveSlot {
  address: AddressRow;
  /** The live page in front, if there is one. */
  now(): LiveHandle | null;
  /** The page of this tab, opened if it was not, for who holds the controls now. */
  show(id: string, control: boolean): LiveHandle;
  drop(): void;
  dispose(): void;
}

/** Shown only on a touch screen while the controls are held (work.css). */
function keyboardButton(view: LiveHandle): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "w-live-kb";
  b.textContent = "Keyboard";
  b.addEventListener("click", (e) => {
    e.stopPropagation(); // not a press on the page
    view.keyboard();
  });
  return b;
}

export function createLiveSlot(d: {
  root: HTMLElement;
  control(): boolean;
  takeControl(): Promise<void>;
  stream(id: string, control: boolean, on: StreamHandlers): StreamHandle;
  later: Clock["later"];
  /** What is known of the browser's own tabs. */
  tabs: RealTabs;
  /** One line about the page ("" when it is over), and whether it means that the controls are gone. */
  note(text: string, lost: boolean): void;
}): LiveSlot {
  let live: { id: string; view: LiveHandle } | null = null;
  const now = (): LiveHandle | null => live?.view ?? null;
  const address = createAddress({ root: d.root, live: now, control: d.control, takeControl: d.takeControl, begin: () => d.note("", false) });
  const settled = (): void => {
    address.settled();
    d.tabs.settled();
  };
  const drop = (): void => {
    if (!live) return;
    live.view.dispose();
    live = null;
    address.page(null);
    d.tabs.settled();
  };
  return {
    address,
    now,
    show(id, control) {
      if (live?.id !== id) drop();
      if (!live) {
        const view = createLiveView({ control, later: d.later, stream: (c, on) => d.stream(id, c, on), note: d.note, page: address.page, tabs: (list) => d.tabs.told(id, list), settled });
        view.el.append(keyboardButton(view));
        live = { id, view };
      }
      live.view.setControl(control);
      return live.view;
    },
    drop,
    dispose() {
      drop();
      address.dispose();
    },
  };
}
