// The names the prototype screens use, for the sample only. A real company has its own people and agents: where no data says who it was, the words are plain.
const SAMPLE = {
  mira: "Mira",
  otto: "Otto",
  sage: "Sage",
  rook: "Rook",
  jordan: "Jordan",
  priya: "Priya",
  dana: "Dana",
  northwind: "Northwind",
  record: "Tidewater Clinic (Dana Kim)",
};
export type Role = keyof typeof SAMPLE;
const PLAIN: Record<Role, string> = {
  mira: "your agent",
  otto: "your agent",
  sage: "your agent",
  rook: "your agent",
  jordan: "you",
  priya: "a teammate",
  dana: "the customer",
  northwind: "your company",
  record: "one record",
};

let names: Record<Role, string> = PLAIN;
/** Only the sample provider calls this. */
export const showSampleCast = (): void => {
  names = SAMPLE;
};

/** In the middle of a sentence. */
export const castName = (r: Role): string => names[r];
/** At the start of a sentence or a label. */
export const CastName = (r: Role): string => names[r].charAt(0).toUpperCase() + names[r].slice(1);
