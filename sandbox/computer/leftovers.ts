// A container of a heavy test carries the number of the process that made it. When that process is gone, the container is a leftover: its desktop and any recording go on until somebody removes it.
export const TEST_PID_LABEL = "vyre.test.pid";

const running = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

export async function removeLeftovers(
  docker: (args: string[]) => Promise<string>,
  alive: (pid: number) => boolean = running,
): Promise<string[]> {
  const format = `{{.Names}} {{.Label "${TEST_PID_LABEL}"}}`;
  const listed = await docker(["ps", "-a", "--filter", `label=${TEST_PID_LABEL}`, "--format", format]);
  const removed: string[] = [];
  for (const line of listed.split("\n")) {
    const [name, pid] = line.trim().split(" ");
    if (!name || !Number(pid) || alive(Number(pid))) continue;
    await docker(["rm", "-f", name]);
    await docker(["volume", "rm", "-f", `${name}-profile`]);
    removed.push(name);
  }
  return removed;
}
