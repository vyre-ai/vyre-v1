// Can this input hold writing? A string counts unless its shape fixes what it may be (a list of values, a format, a pattern) or it is an id.
type Shape = Record<string, unknown>;
const ID_NAME = /(^id|Id|Ids)$/;

export function free(input: unknown, defs: unknown): boolean {
  const walk = (s: Shape | undefined, name: string, seen: ReadonlySet<string>): boolean => {
    if (!s || typeof s !== "object") return false;
    const ref = s["$ref"];
    if (typeof ref === "string") {
      const key = ref.replace("#/$defs/", "");
      return !seen.has(key) && walk((defs as Record<string, Shape>)[key], name, new Set([...seen, key]));
    }
    for (const branch of ["anyOf", "oneOf", "allOf"]) if (((s[branch] ?? []) as Shape[]).some((x) => walk(x, name, seen))) return true;
    if (s["type"] === "string") return !s["enum"] && s["const"] === undefined && !ID_NAME.test(name) && !s["format"] && !s["pattern"];
    if (s["items"]) return walk(s["items"] as Shape, name, seen);
    const props = s["properties"] as Record<string, Shape> | undefined;
    if (props && Object.entries(props).some(([k, v]) => k !== "idempotencyKey" && walk(v, k, seen))) return true;
    if (s["type"] === "object" && s["additionalProperties"]) return true;
    return Object.keys(s).length === 0;
  };
  return walk(input as Shape, "", new Set());
}
