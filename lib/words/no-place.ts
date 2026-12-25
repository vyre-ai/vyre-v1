// Nobody can be let in: every place of the license is taken, or there is no license and Vyre is free for one person only. Every way in says it with these words.

/** Without a license the button that takes a code belongs beside the sentence, so it has its own code. `covered` is 0 then. */
export const noPlace = (covered: number, full: string): ["permission.license_required" | "permission.limit", string] =>
  covered === 0 ? ["permission.license_required", NEEDS_LICENSE] : ["permission.limit", full];

export const NEEDS_LICENSE = "Vyre is free for one person on their own computer. To work here with somebody else, enter a license code first.";
/** Said to the one who comes in, who cannot enter a code. */
export const NEEDS_LICENSE_THERE = "This Space needs a Vyre license before a second person can join. Ask the person who invited you.";
