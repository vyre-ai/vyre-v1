// A published page loads nothing from outside its own text (design part 24), and that includes the files beside it. So a page given as a folder is folded into one file here: its style sheets, scripts
// and pictures go into the page. Only names that are in the folder are touched; any other address stays as written and the closed page refuses it.

interface Given {
  path: string;
  base64: string;
  mime: string;
}

/** `ref` as written in a file at `from`, to a name in the folder, or null when it points somewhere else. */
function inFolder(ref: string, from: string): string | null {
  if (/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref)) return null;
  const parts = ref.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const raw of (ref.split(/[?#]/)[0] as string).split("/")) {
    // a name with a space is written %20 in a page
    const p = raw.replace(/(%[0-9a-f]{2})+/gi, (code) => {
      try {
        return decodeURIComponent(code);
      } catch {
        return code; // not a written-out name: kept as it stands
      }
    });
    if (p === "" || p === ".") continue;
    if (p === "..") parts.pop();
    else parts.push(p);
  }
  return parts.join("/");
}

/** The folded page, and the folder's files that did not get into it: the closed page cannot load those. */
export function onePage(files: readonly Given[]): { page: string; leftOut: string[] } | null {
  const byName = new Map(files.map((f) => [f.path.replace(/^\.?\//, ""), f]));
  const index = byName.get("index.html");
  if (!index) return null;
  const used = new Set(["index.html"]);
  const textOf = (f: Given): string => Buffer.from(f.base64, "base64").toString("utf8");
  const found = (ref: string, from: string): { name: string; file: Given } | null => {
    const name = inFolder(ref, from);
    const file = name === null ? undefined : byName.get(name);
    if (file) used.add(name as string);
    return file ? { name: name as string, file } : null;
  };
  const asData = (ref: string, from: string): string | null => {
    const hit = found(ref, from);
    return hit ? `data:${hit.file.mime};base64,${hit.file.base64}` : null;
  };
  const styled = (css: string, from: string): string =>
    css.replace(/url\(\s*(["\x27]?)([^"\x27)]+)\1\s*\)/gi, (all, q: string, ref: string) => {
      const data = asData(ref, from);
      return data ? `url(${q}${data}${q})` : all;
    });

  const late: string[] = [];
  let page = textOf(index);
  page = page.replace(/<link\b[^>]*>/gi, (tag) => {
    const href = /\bhref\s*=\s*["\x27]([^"\x27]+)["\x27]/i.exec(tag)?.[1];
    const hit = /\brel\s*=\s*["\x27]?stylesheet\b/i.test(tag) && href ? found(href, "index.html") : null;
    return hit ? `<style>${styled(textOf(hit.file), hit.name).replace(/<\/style/gi, "<\\/style")}</style>` : tag;
  });
  page = page.replace(/<script\b([^>]*)\bsrc\s*=\s*["\x27]([^"\x27]+)["\x27]([^>]*)>\s*<\/script>/gi, (all, before: string, src: string, after: string) => {
    const hit = found(src, "index.html");
    if (!hit) return all;
    const attrs = `${before} ${after}`;
    const module = /\btype\s*=\s*["\x27]?module\b/i.test(attrs);
    const script = `<script${module ? " type=\"module\"" : ""}>${textOf(hit.file).replace(/<\/script/gi, "<\\/script")}</script>`;
    // a deferred or module script waits for the page to be there; written in place it would run too early
    if (!module && !/\bdefer\b/i.test(attrs)) return script;
    late.push(script);
    return "";
  });
  page = page.replace(/(<(?:img|source|audio|video)\b[^>]*?\b(?:src|poster)\s*=\s*)(["\x27])([^"\x27]+)\2/gi, (all, head: string, q: string, ref: string) => {
    const data = asData(ref, "index.html");
    return data ? `${head}${q}${data}${q}` : all;
  });
  const end = page.toLowerCase().lastIndexOf("</body>");
  if (late.length > 0) page = end < 0 ? page + late.join("") : page.slice(0, end) + late.join("") + page.slice(end);
  return { page, leftOut: [...byName.keys()].filter((name) => !used.has(name)) };
}
