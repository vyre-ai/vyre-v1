// Doctor says when the engine's scratch folder is on a shared folder (a Mac's folder in Docker's virtual machine), where a unix socket cannot be made private and every agent turn fails with
// engine.mcp_unavailable (Larkin, 1 Dec 2026). The mount table is read from /proc/self/mountinfo; the tests give it as text.
import test from "node:test";
import assert from "node:assert/strict";
import { mountOf, scratchFinding } from "../src/daemon/doctor.ts";

const ROOT = "26 1 254:1 / / rw,relatime - ext4 /dev/vda1 rw";
const SHARED = "40 26 0:35 / /data rw,relatime - virtiofs mount0 rw";
const VOLUME = "41 40 254:1 /var/lib/docker/volumes/vyre-scratch/_data /data/scratch rw,relatime - ext4 /dev/vda1 rw";

test("scratch on the Mac's shared folder is a finding with the way out; on a volume inside the VM or a local disk it is fine", () => {
  const shared = scratchFinding("/data", [ROOT, SHARED].join("\n"))!;
  assert.equal(shared.key, "host.scratch");
  assert.equal(shared.state, "degraded");
  assert.match(
    shared.detail,
    /scratch folder \(\/data\/scratch\) is on a shared folder \(virtiofs, mounted at \/data\)/,
  );
  assert.match(shared.detail, /engine\.mcp_unavailable/);
  assert.match(shared.next, /vyre-server update/);
  // the volume mounted over /data/scratch is the longer mount: it wins, and it is a local disk of the VM
  const volume = scratchFinding("/data", [ROOT, SHARED, VOLUME].join("\n"))!;
  assert.equal(volume.state, "healthy");
  assert.match(volume.detail, /ext4 \(\/data\/scratch\)/);
  assert.equal(scratchFinding("/data", ROOT)!.state, "healthy");
  // every kind of shared file system, a trailing slash on the data folder, a mount point with an escaped space
  for (const type of ["9p", "nfs4", "cifs", "smb3", "vboxsf", "fakeowner", "fuse.sshfs", "fuse.grpcfuse"])
    assert.equal(scratchFinding("/data/", `${ROOT}\n40 26 0:35 / /data rw - ${type} x rw`)!.state, "degraded", type);
  assert.equal(
    scratchFinding("/data", `${ROOT}\n40 26 0:35 / /data rw - fuse.overlayfs x rw`)!.state,
    "healthy",
    "a local overlay is no shared folder",
  );
  assert.equal(
    mountOf(`${ROOT}\n40 26 0:35 / /Mac\\040Data rw - virtiofs x rw`, "/Mac Data/scratch")?.type,
    "virtiofs",
  );
  // a mount that only shares a name prefix is not the folder's mount
  assert.equal(mountOf(`${ROOT}\n40 26 0:35 / /dat rw - virtiofs x rw`, "/data/scratch")?.type, "ext4");
});

test("no finding where the mount table cannot be read or names nothing", () => {
  assert.equal(scratchFinding("/data", null), null);
  assert.equal(scratchFinding("/data", ""), null);
  assert.equal(scratchFinding("/data", "garbage"), null);
});
