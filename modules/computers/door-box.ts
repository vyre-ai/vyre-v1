// A box (agent computer, Space browser) and the internet setting it was made under (731). With an address set its network has no road out; one made under the other setting is never reused.
import type { DockerHttp } from "../../sandbox/src/docker.ts";

/** Whether a network has no road out; null when there is no such network. */
export async function networkInternal(http: DockerHttp, name: string): Promise<boolean | null> {
  const r = await http({ method: "GET", path: `/networks/${name}` });
  if (r.status === 404) return null;
  if (r.status !== 200) throw new Error(`the network could not be read (${r.status})`);
  return (JSON.parse(new TextDecoder().decode(r.body)) as { Internal?: boolean }).Internal === true;
}

/** Before a computer starts: one made under another internet setting is made again, keeping its disk. Otherwise vyred joins its side of the door again (vyred may be a new container since). */
export async function fitToDoor(
  o: { door?: () => string | null; runner?: unknown; http?: DockerHttp },
  network: string,
  remake: (() => Promise<void>) | null,
  rejoin: () => Promise<void>,
): Promise<void> {
  if (!o.door || !o.runner || !o.http) return;
  const want = Boolean(o.door());
  const is = await networkInternal(o.http, network);
  if (is === want) return want ? rejoin() : undefined;
  // never remove a computer that cannot be made again
  if (!remake) throw new Error("this computer was made under another internet setting and has no agent to make it again for");
  await remake();
}

/** Running, with an address set, on a network that still has a road out. A network that cannot be read counts as one. */
export async function outsideDoor(o: { door?: () => string | null; runner?: unknown; http?: DockerHttp; api: { containerRunning(name: string): Promise<boolean | null> } }, container: string, network: string): Promise<boolean> {
  if (!o.door?.() || !o.runner || !o.http) return false;
  if ((await o.api.containerRunning(container)) !== true) return false;
  return (await networkInternal(o.http, network).catch(() => null)) !== true;
}
