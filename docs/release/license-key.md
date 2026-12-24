# The license key

Vyre checks a license file that is signed with one secret key. Every release has the matching public key built in.

- Make the key with `node services/license/src/keygen.ts`, on your own computer, once. It prints the secret key and the public key.
- Keep the secret key in a password manager. Never put it in the code, a chat or a build machine.
- The release job needs only public values: the repository variables named in `runbook.md`.
- If the secret key is lost or stolen, it takes a new key, a new release and an update on every server.
