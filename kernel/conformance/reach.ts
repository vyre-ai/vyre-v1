// The conformance suite judges every ring, so a law test sometimes needs a module the kernel may not import (K4 reads what the terminal hands a process).
// This is the one named door for that: a computed import, listed in scripts/boundaries.json under dynamicOk, used by tests only. Nothing in kernel/src uses it.
export const reach = (repoPath: string): Promise<any> => import(new URL(`../../${repoPath}`, import.meta.url).href); // standard-ok: a computed import has no static type, the caller knows its module
