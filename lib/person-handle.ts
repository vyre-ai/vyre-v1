// The short handle an agent uses for a person: their first name in lower case and four characters of their id ("alina-0c6"). Tools resolve it; the model names people and never reads ids.
export const handleOf = (name: string, id: string): string =>
  `${(name.split(" ")[0] || name).toLowerCase().replace(/[^a-z0-9]+/g, "") || "person"}-${id.replace(/^usr_/, "").slice(-4)}`;

/** Could these words stand for this person: their handle, their name, or their first name? */
export const mayMean = (words: string, name: string, id: string): boolean => {
  const said = words.trim().toLowerCase();
  return said !== "" && [handleOf(name, id), name.toLowerCase(), (name.split(" ")[0] ?? "").toLowerCase()].includes(said);
};

/** The one person these words stand for: their handle, else their name or first name. Null when they fit nobody, or more than one. */
export const personMeant = (words: string, people: readonly { id: string; name: string }[]): string | null => {
  const said = words.trim().toLowerCase();
  const byHandle = people.filter((p) => handleOf(p.name, p.id) === said);
  const fits = byHandle.length > 0 ? byHandle : people.filter((p) => mayMean(said, p.name, p.id));
  return fits.length === 1 ? fits[0]!.id : null;
};
