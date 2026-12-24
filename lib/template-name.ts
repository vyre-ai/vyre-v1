// Which template a name means. The document maker and the question before it read a name the same way, so what a person said yes to is what gets made.
export interface NamedTemplate {
  fileId: string;
  name: string;
}

/** A name with a single exact answer, else the templates whose name holds it. `exact` is true when more than one template is called exactly that. */
export async function templatesNamed<T extends NamedTemplate>(wanted: string, list: (name?: string) => Promise<readonly T[]>): Promise<{ near: readonly T[]; all: readonly T[]; exact: boolean }> {
  const text = wanted.trim();
  const same = await list(text);
  if (same.length > 0) return { near: same, all: same, exact: same.length > 1 };
  const all = await list();
  return { near: all.filter((t) => t.name.toLowerCase().includes(text.toLowerCase())), all, exact: false };
}
