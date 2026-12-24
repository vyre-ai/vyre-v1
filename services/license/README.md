# Vyre license service

Vyre 2.0 runs on the customer's own computers and servers, and each Space runs only with a license file signed by us. This
service issues, renews and cancels those licenses. It is ours: customers never run it.

## What it knows

Per license: an id, a hashed code (the plain code is shown once, when issued), the customer's name, the paid seat count,
features, the Space key it is bound to, and whether it was cancelled. Per use: the license id, the time, the seat count
the Space reported and the Vyre version. Nothing about a customer's work is sent to it or stored. A test pins the
columns of the `uses` table.

## Run it

Node 24 (it uses the built-in `node:sqlite`). No dependencies.

    LICENSE_SIGNING_SEED=...   32 byte Ed25519 seed, base64url. Required. Never logged.
    LICENSE_ADMIN_TOKEN=...    at least 32 random characters. Required. Never logged.
    LICENSE_DB=/data/license.sqlite   default ./license.sqlite
    PORT=8787
    LICENSE_TRUST_PROXY=       unset or 0: the caller is the address of the connection
                               x-real-ip: behind Railway's edge, which sets that header
                               1: behind a proxy that sets x-forwarded-for; the last entry is taken as the caller
                               (any other value stops the start)

    node services/license/src/main.ts

On start it prints the public key that matches the seed. That key must equal the one the kernel was built with (the build
input for the Vyre license key). Put the service behind TLS; Spaces refuse any address that is not `https://`.

Make the signing key once, on a trusted machine, with `node services/license/src/keygen.ts`. It prints the seed and the
public key. The seed goes into the host's secret store and nowhere else. Losing it means no license can be issued; leaking it
means anyone can. Back up the database and the seed separately. Changing the key needs a new kernel build, because the
public key is compiled in.

## The release build

The kernel is built with two inputs, never committed: `VYRE_LICENSE_PUBKEY` (the public key this service prints at start) and
`VYRE_LICENSE_URL` (this service's https address). The release job runs
`node scripts/release/license-stamp.ts <staged kernel/src/license/build.ts>` with both set; it fails the build when either is missing or
malformed, or when the file was already stamped. A stamped build is a release: it refuses the development flag and needs a license.
This step is to be added to the release job when signing and release work lands.

## Spaces call these (public, limited)

- `POST /v1/activate` and `POST /v1/renew`, body `{ code, spaceKey, seats, version, sig }`. `sig` is the Space key's
  signature over the first four. Answer `200 { license }` (a signed file), `200 { revoked }` (a signed cancellation, on
  renew), or `{ error }` with `unknown_code` 404, `code_in_use` 409, `bad_request` 400, `rate_limited` 429, `revoked` 403.
- Limits: 20 tries a minute per address and 5 a minute per code. Bodies over 4 KB are refused.
- A code binds to the first Space key that activates it. A second Space gets `code_in_use` until support runs `rebind`.
- A license file lasts 30 days. An online Space renews daily, so a cancellation reaches it within a day. Offline, it keeps
  working to the end of the file and 14 days after, then agents stop and automations pause; reading and exporting never stop.

## What it does not do yet

Billing. A license is valid until it is cancelled; tying issue and cancel to payments is the next step. There is one
signing key and no rotation. The rate limits are in memory, so they restart with the process and are per instance.

## Tests

    node scripts/test-run.mjs --files services/license/tests/service.test.ts services/license/tests/http.test.ts services/license/tests/deploy.test.ts
