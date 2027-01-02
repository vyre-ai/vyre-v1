// The check on a computer's container config, kept apart from the host that builds it (impl.ts).
import type { ContainerConfig } from "../../sandbox/src/docker.ts";

/** What a computer container must never have, as code: returns what is wrong, empty when it is within the profile. */
export function reviewComputerConfig(c: ContainerConfig): string[] {
  const h = c.HostConfig;
  const bad: string[] = [];
  if (h.Privileged) bad.push("privileged");
  if (!h.CapDrop.includes("ALL")) bad.push("capabilities are not all dropped");
  if (h.CapAdd.length > 0) bad.push("capabilities added");
  if (!h.SecurityOpt.includes("no-new-privileges:true")) bad.push("new privileges allowed");
  if (!h.SecurityOpt.some((x) => x.startsWith("seccomp=") && x !== "seccomp=unconfined"))
    bad.push("no seccomp profile");
  if (h.SecurityOpt.some((x) => x.endsWith("=unconfined"))) bad.push("a security profile is switched off");
  if (h.Devices.length > 0) bad.push("devices");
  if (h.PidMode !== "") bad.push("host pid namespace");
  if (h.IpcMode !== "private") bad.push("shared ipc namespace");
  if (h.NetworkMode === "host") bad.push("host network");
  if (h.Binds.some((b) => b.includes("docker.sock"))) bad.push("docker socket");
  const SYSTEM = new Set([
    "/",
    "/etc",
    "/var",
    "/usr",
    "/root",
    "/home",
    "/proc",
    "/sys",
    "/dev",
    "/boot",
    "/lib",
    "/bin",
    "/sbin",
  ]);
  if (h.Binds.some((b) => SYSTEM.has((b.split(":")[0] ?? "").replace(/\/+$/, "") || "/")))
    bad.push("a system folder is bound");
  if (h.PidsLimit <= 0 || h.Memory <= 0) bad.push("no process or memory limit");
  return bad;
}
