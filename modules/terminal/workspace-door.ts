// A workspace's own network under the Space's "Internet address" (731): no road out, and vyred's container joined to it as the one door.
import type { DockerHttp } from "../../sandbox/src/docker.ts";

type Door = { door?: () => string | null; ingress?: string; alias?: string };

export const workspaceNetworkBody = (name: string, agentId: string, o: Door) => ({
  Name: name,
  Driver: "bridge",
  CheckDuplicate: true,
  ...(o.door?.() ? { Internal: true } : {}),
  Labels: { "vyre.workspace": agentId },
});

/** A network of this name from before the setting changed has the other rule. */
export async function hasOtherRule(http: DockerHttp, name: string, o: Door): Promise<boolean> {
  const old = await http({ method: "GET", path: `/networks/${name}` });
  if (old.status !== 200) return false;
  return ((JSON.parse(new TextDecoder().decode(old.body)) as { Internal?: boolean }).Internal === true) !== Boolean(o.door?.());
}

/** With an address set vyred joins the network; the answer is what went wrong, null when it is in. */
export async function joinDoor(http: DockerHttp, name: string, o: Door): Promise<string | null> {
  if (!o.door?.() || !o.ingress) return null;
  const joined = await http({
    method: "POST",
    path: `/networks/${name}/connect`,
    json: { Container: o.ingress, EndpointConfig: { Aliases: [o.alias ?? "vyre-host"] } },
  });
  const said = new TextDecoder().decode(joined.body);
  return joined.status === 200 || /already exists/i.test(said) ? null : `${joined.status}: ${said.slice(0, 200)}`;
}

/** Delete a network of one workspace; vyred leaves it first, where it had joined. */
export async function dropWorkspaceNetwork(http: DockerHttp, name: string, o: Door) {
  if (o.ingress) await http({ method: "POST", path: `/networks/${name}/disconnect`, json: { Container: o.ingress, Force: true } }).catch(() => null);
  return http({ method: "DELETE", path: `/networks/${name}` }).catch(() => null);
}

/** With an address set, a running workspace whose network still has a road out is stopped; the answer is how many would not stop. Its next command wakes it behind the door. */
export async function stopOpenWorkspaces(http: DockerHttp, stop: (name: string) => Promise<unknown>, o: Door): Promise<number> {
  if (!o.door?.()) return 0;
  const r = await http({ method: "GET", path: "/containers/json", query: { all: "false", filters: JSON.stringify({ label: ["vyre.workspace"] }) } });
  if (r.status !== 200) throw new Error(`the workspaces could not be listed (${r.status})`);
  const rows = JSON.parse(new TextDecoder().decode(r.body)) as Array<{ Id: string; Names?: string[]; HostConfig?: { NetworkMode?: string } }>;
  let open = 0;
  for (const x of rows) {
    const net = x.HostConfig?.NetworkMode ?? "";
    if (net === "none") continue;
    // a network that cannot be read is treated as open
    const got = await http({ method: "GET", path: `/networks/${net}` }).catch(() => null);
    if (got?.status === 200 && (JSON.parse(new TextDecoder().decode(got.body)) as { Internal?: boolean }).Internal === true) continue;
    await stop(x.Names?.[0]?.replace(/^\//, "") ?? x.Id).catch(() => open++);
  }
  return open;
}
