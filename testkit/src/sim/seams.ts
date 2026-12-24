// What the law tests and the simulated month read from the host side, in one place: the real gate hook and the real registry. The conformance suite under kernel/
// may import the testkit and nothing else outside the kernel (scripts/boundaries.json B7), so these pass through here.
export { createGateHook } from "../../../host/src/daemon/gate-hook.ts";
export { registry } from "../../../generated/registry.ts";
export { createTextSource } from "../../../host/src/seams/text-source.ts";
export { createRateLimiter, createInvoke, indexCapabilities } from "../../../host/src/invoke.ts";
