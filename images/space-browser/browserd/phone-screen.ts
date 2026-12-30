// A phone that holds the controls gets the page as a phone sees it: its width, touch, and a phone browser's name. Chrome keeps all of that only while the connection that asked is open, so closing it is how the wide page comes back.
import type { Cdp } from "../../agent-computer/agentd/cdp.ts";

export interface Screen {
  width: number;
  height: number;
}

const MS = 5000;

const within = (n: unknown, min: number, max: number): n is number => Number.isInteger(n) && (n as number) >= min && (n as number) <= max;

/** The screen in a viewer's message, or null when it is none a phone could have. */
export function screenOf(m: { width?: unknown; height?: unknown }): Screen | null {
  return within(m.width, 320, 600) && within(m.height, 300, 1200) ? { width: m.width, height: m.height } : null;
}

/** The same browser, named as its phone build names itself. */
export const phoneName = (name: string): string =>
  name.replace(/\([^)]*\)/, "(Linux; Android 10; K)").replace("HeadlessChrome", "Chrome").replace(/ (Mobile )?Safari\//, " Mobile Safari/");

export async function wearPhone(c: Cdp, s: Screen): Promise<void> {
  const r = await c.send<{ result: { value: string } }>("Runtime.evaluate", { expression: "navigator.userAgent", returnByValue: true }, MS);
  await c.send("Emulation.setDeviceMetricsOverride", { width: s.width, height: s.height, deviceScaleFactor: 2, mobile: true }, MS);
  await c.send("Emulation.setTouchEmulationEnabled", { enabled: true }, MS);
  const version = /Chrome\/(\d+)/.exec(r.result.value)?.[1] ?? "";
  await c.send(
    "Emulation.setUserAgentOverride",
    {
      userAgent: phoneName(r.result.value),
      userAgentMetadata: {
        brands: [{ brand: "Chromium", version }],
        platform: "Android",
        platformVersion: "10",
        architecture: "",
        model: "",
        mobile: true,
      },
    },
    MS,
  );
}

/** Closing the line alone leaves Chrome at a phone's width, so the size is taken back first. */
export async function takeOffPhone(c: Cdp): Promise<void> {
  // the name first: once the page is wide, the next load already asks as a computer
  await c.send("Emulation.setUserAgentOverride", { userAgent: "" }, MS);
  await c.send("Emulation.clearDeviceMetricsOverride", {}, MS);
  await c.send("Emulation.setTouchEmulationEnabled", { enabled: false }, MS);
}
