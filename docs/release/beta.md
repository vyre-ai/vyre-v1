# Plan: a quick beta for the server and the Mac app

A plan only. Nothing of it is built.

## Wanted

Larkin gets betas often: all tests run, no wait for the click runs, nobody approves. Everyone else gets the Sunday release.

## What stands in the way

Every server and Mac app trusts one signing key, for beta and stable alike. Today that key works only after Ivan says yes. If a beta signed with it without a yes, bad code in that job could sign an update that every customer accepts.

## The way

1. **A second key for betas.** Only servers and apps that chose the beta channel trust it. A stable install never does.
2. One normal release first, so installed servers and apps learn the second key.
3. Then a `beta` run on every change to main: the whole suite, kits, images, security; no click runs; signed with the beta key in its own environment (main only, no reviewer).
4. Sunday's release stays as it is: click runs, Ivan's yes, the stable key.

Until step 2 has shipped, a server or Mac beta keeps Ivan's yes. The iPhone beta does not depend on any of this.

With no approval, everything joined into main reaches Larkin's servers. The tests are the only thing in between.
