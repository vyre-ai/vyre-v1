# The licence key: how it is made and where it is kept

One page, for Ivan. **Nobody makes the real key before Ivan says so.**

## The two minutes

On your own Mac, in Terminal. Have your password manager open.

1. Get a copy of the private `vyre-license` repository into a folder named `vyre-key`
2. `node vyre-key/services/license/src/keygen.ts` (Node 22.18 or newer)
3. In a new secure note named "Vyre licence signing key", paste all three lines.
4. In the same note, add an admin password: a long random one from the password manager, labelled `LICENSE_ADMIN_TOKEN`.
5. Clear and close the window (Cmd K, then Cmd W). Delete the folder: `rm -rf vyre-key`.

That is all that has to happen on your Mac. Putting the key on the service and telling the release job come later, from the note; both are below.

## What it is

Every licence is a small file that we sign. The signature is made with one secret key. Every copy of Vyre that we release has the matching public key built in, and believes only files signed with that secret key.

- **If the key is lost,** we can issue and renew no licence. Fixing it means a new key, a new release, and every customer updating.
- **If someone steals it,** they can make licences that look like ours. Fixing that is the same: new key, new release.

## Making it (once, about five minutes)

1. Do this on your own computer, not on a build machine and not in a chat with an agent.
2. In a copy of the license service (its own private repository, `vyre-license`), run: `node services/license/src/keygen.ts`
3. It prints three lines:
   - `LICENSE_SIGNING_SEED`: **the secret key.**
   - `PUBLIC_KEY`: the public half. Not secret.
   - `PUBLIC_KEY_FINGERPRINT`: a short check value for the public half. Not secret.
4. Before you close the window, put them in the places below. Then close it.

## Where the secret key lies (two places, never more)

1. **The running service:** as the secret variable `LICENSE_SIGNING_SEED` on Railway.
2. **The second copy:** a secure note in your password manager, named "Vyre licence signing key".

It never goes into the code, GitHub, a chat, a mail or a file on a disk.

The service also needs an admin password (`LICENSE_ADMIN_TOKEN`), which you use to issue and cancel licences. Make a long random one, and keep it in the same two places. If it leaks, set a new one on Railway. Nothing else has to change.

## The address of the service

The address is built into every released copy, and a released copy keeps asking there. **Use an address on a domain we own** (for example `license.` and then our domain), not the one Railway gives. Then we can move the service later without a new release.

## Telling the release job

In the repository that releases 2.0, under Settings, Secrets and variables, Actions, **Variables**, add three:

| Name | Value |
|---|---|
| `VYRE_LICENSE_PUBKEY` | the `PUBLIC_KEY` line |
| `VYRE_LICENSE_PUBKEY_FINGERPRINT` | the `PUBLIC_KEY_FINGERPRINT` line |
| `VYRE_LICENSE_URL` | the service address, starting with `https://` |

If one is missing or they do not match, the release stops at its first step.

## After it is set up

1. Start the service (`services/license/README.md` in the private `vyre-license` repository has the commands). Its first log line says which public key it signs with. **It must be the same as `PUBLIC_KEY`.**
2. Issue one code to yourself and try it on a new Space, before Larkin and Larkin get theirs.

## The customer list

The service also holds who has which licence. That is backed up separately from the key (see the same README). Losing the list does not lose the key, and losing the key does not lose the list.
