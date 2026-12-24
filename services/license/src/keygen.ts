// Makes the signing key pair, once. Run it on a trusted machine, put the seed in the host's secret store as
// LICENSE_SIGNING_SEED, and give the public key to the kernel build as its license key input. The seed is printed only here.
import { ed25519Pair } from "../../../kernel/src/seal/index.ts";
import { fingerprintOf } from "../../../scripts/release/license-stamp.ts";
import { out } from "./log.ts";

const k = ed25519Pair();
out(`LICENSE_SIGNING_SEED=${k.seed}`);
out(`PUBLIC_KEY=${k.pub}`);
out(`PUBLIC_KEY_FINGERPRINT=${fingerprintOf(k.pub)}`);
