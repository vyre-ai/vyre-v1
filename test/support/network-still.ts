// A real container that starts or stops changes this machine's network (a new bridge, a new address), and Chrome then drops every file it is loading (net::ERR_NETWORK_CHANGED). Two things for
// a walk with real containers: wait until the network has been still for a moment before a page opens, and tell that one failure from every other.
import fs from "node:fs";
import os from "node:os";

/** The machine's interfaces and addresses. An IPv6 address counts as changed again when the machine has finished checking it, a second or two after the container is up (/proc/net/if_inet6). */
function networkNow(): string {
  const six = "/proc/net/if_inet6";
  return JSON.stringify(os.networkInterfaces()) + (fs.existsSync(six) ? fs.readFileSync(six, "utf8") : "");
}

/** Waits until the network has been the same for `stillMs`. False when it kept changing for `maxMs` (a shared machine where others start containers). */
export async function networkStill(
  o: { stillMs?: number; maxMs?: number; read?: () => string } = {},
): Promise<boolean> {
  const read = o.read ?? networkNow;
  const stillMs = o.stillMs ?? 2_500;
  const began = performance.now();
  let last = read();
  let since = began;
  while (performance.now() - since < stillMs) {
    if (performance.now() - began > (o.maxMs ?? 20_000)) return false;
    await new Promise((r) => setTimeout(r, 50));
    const now = read();
    if (now !== last) {
      last = now;
      since = performance.now();
    }
  }
  return true;
}

/**
 * Whether a page that did not open failed for the network change and nothing else: `logs` are the seat's lines since the page was asked for. A request the browser itself called off when the page
 * was left (ERR_ABORTED) says nothing either way; any other lost request, a server error or an error of the page's code means no. When only some of the scripts were lost, the ones that did arrive say that the bundler's own
 * __d or __r (defined in a lost one) is missing: that is the same failure, not another.
 */
export function onlyNetworkChanged(logs: readonly string[], pageErrors: readonly string[]): boolean {
  const lost = logs.filter((l) => l.includes(" request failed ") && !l.includes("net::ERR_ABORTED"));
  return (
    pageErrors.every((e) => /^__[dr] is not defined$/.test(e)) &&
    !logs.some((l) => /^5\d\d /.test(l)) &&
    lost.length > 0 &&
    lost.every((l) => l.includes("net::ERR_NETWORK_CHANGED"))
  );
}
