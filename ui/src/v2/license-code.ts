// What a license code looks like, and the words for one that does not. Every screen that takes a code checks this first, because the
// server refuses another shape with a general sentence (manifests/settings.ts, license.activate).
export const LICENSE_SHAPE = /^[A-Za-z0-9-]{16,64}$/;
export const BAD_LICENSE_CODE = "That does not look like a license code. Check it and try again.";
