// A browser that never starts (owner, 30 Nov 2026): the bar never says "Almost ready" for more than 20 s, says why in plain words, and offers Try again.
import test from "node:test";
import assert from "node:assert/strict";
import { barOf } from "./BrowserSheet.tsx";
import { START_GIVE_UP_MS, startReason } from "./work-model.ts";
import type { BrowserView } from "./work-model.ts";
import { unavailableLine } from "../../../shell/providers/browser-data.tsx";

const closed: BrowserView = { state: "closed", canTakeOver: true, sites: [] };

test("a start inside 20 s with no refusal still says it is starting, in stages", () => {
  const b = barOf(closed, "Dex", false, 5_000);
  assert.equal(b.title, "Starting the browser");
  assert.equal(b.action, null);
  assert.equal(barOf(closed, "Dex", false, START_GIVE_UP_MS - 1).title, "Starting the browser");
});

test("a start that has taken 20 s is not almost ready: it did not start, with Try again", () => {
  const b = barOf(closed, "Dex", false, START_GIVE_UP_MS);
  assert.equal(b.title, "The browser did not start");
  assert.equal(b.tone, "bad");
  assert.equal(b.action, "retry");
  assert.ok(!/Almost ready/.test(`${b.title} ${b.note}`));
});

test("a refused start says the real reason at once: no Docker, a container that would not start, a missing image, anything else in the server's own words", () => {
  const none = startReason("The Space browser is not running on this host.", true);
  assert.equal(none.title, "This computer can't run a browser");
  assert.match(none.note, /Docker isn't running/);
  const team = startReason("The Space browser is not running on this host.", false);
  assert.match(team.title, /nowhere to run a browser yet/);
  assert.ok(!/Console/.test(team.note), "never names a page the person may not open");
  const exited = startReason(
    "The Space browser could not make its container. It will be tried again on the next call.",
    true,
  );
  assert.equal(exited.title, "The browser stopped");
  assert.equal(exited.stops, true);
  assert.match(
    startReason("The Space browser image vyre/space-browser:1 is not on this server.").title,
    /not installed/,
  );
  assert.equal(startReason("Waiting for room.").note, "Waiting for room.");
  const refused = barOf(closed, "Dex", false, 2_000, "The Space browser is not running on this host.", true);
  assert.equal(refused.title, "This computer can't run a browser");
  assert.equal(refused.action, "retry");
});

test("a browser that stopped and is being started again by itself says so; once the tries are used it says why and keeps Try again", () => {
  const said = "The Space browser could not look at its container. It will be tried again on the next call.";
  assert.equal(barOf(closed, "Dex", false, 2_000, said, true, true).note, "Starting it again...");
  const out = barOf(closed, "Dex", false, 2_000, said, true, false);
  assert.match(out.note ?? "", /Docker may not be running/);
  assert.equal(out.action, "retry");
});

test("the Browser section's own line names the computer: this one on a Personal Space, the Space's server on a team Space", () => {
  const e = new Error("The Space browser is not running on this host.");
  assert.match(unavailableLine(e, true), /^This computer can't run a browser\. Docker isn't running here/);
  assert.match(unavailableLine(e, false), /^This Space has nowhere to run a browser yet\./);
  assert.equal(unavailableLine(new Error("Waiting for room.")), "Waiting for room.");
});

test("a start that is over is one centred state with one Try again; while it is started again by itself it is a spinner and no button", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { BrowserNotStarted, AGAIN_NOTE, startOver } = await import("./BrowserNotStarted.tsx");
  const over = renderToStaticMarkup(
    <BrowserNotStarted
      title="The browser stopped"
      note="Docker may not be running on this computer."
      busy={false}
      onRetry={() => undefined}
    />,
  );
  assert.ok(over.includes("The browser stopped") && over.includes("Docker may not be running"));
  assert.equal(over.split('data-testid="browser-retry"').length - 1, 1, "one Try again");
  const again = renderToStaticMarkup(
    <BrowserNotStarted title="The browser stopped" note={AGAIN_NOTE} busy={false} onRetry={() => undefined} />,
  );
  assert.ok(again.includes("browser-starting-again") && !again.includes('data-testid="browser-retry"'));
  assert.equal(startOver(barOf(closed, "Dex", false, 30_000)), true);
  assert.equal(
    startOver(barOf(closed, "Dex", false, 2_000)),
    false,
    "still starting: the skeleton and the stage words",
  );
});

test("no browser can run: the way on is a computer to add where this person may open the page, and 'Ask an admin' where they may not", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { BrowserNotStarted, ASK_ADMIN } = await import("./BrowserNotStarted.tsx");
  const err: BrowserView = {
    state: "error",
    canTakeOver: false,
    sites: [],
    said: "The Space browser is not running on this host.",
  };
  const bar = barOf(err, "Dex", false, 0, null, false);
  assert.equal(bar.action, "setup");
  assert.match(bar.title, /nowhere to run a browser yet/);
  const admin = renderToStaticMarkup(
    <BrowserNotStarted
      title={bar.title}
      note={bar.note}
      busy={false}
      needsSetup
      setup={{ label: "Add a computer", open: () => undefined }}
      onRetry={() => undefined}
    />,
  );
  assert.ok(
    admin.includes('data-testid="browser-setup"') &&
      admin.includes("Add a computer") &&
      !admin.includes("browser-retry"),
  );
  const member = renderToStaticMarkup(
    <BrowserNotStarted
      title={bar.title}
      note={bar.note}
      busy={false}
      needsSetup
      setup={null}
      onRetry={() => undefined}
    />,
  );
  assert.ok(
    member.includes(ASK_ADMIN) && !member.includes("browser-setup") && !member.includes("browser-retry"),
    "no button, and the words say who to ask",
  );
  const loading = renderToStaticMarkup(
    <BrowserNotStarted
      title={bar.title}
      note={bar.note}
      busy={false}
      needsSetup
      setup={undefined}
      onRetry={() => undefined}
    />,
  );
  assert.ok(
    !loading.includes("browser-setup") && !loading.includes(ASK_ADMIN),
    "no button and no claim while it is still being asked",
  );
});
