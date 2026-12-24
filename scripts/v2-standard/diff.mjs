// Parse the output of `git diff --unified=0`: per file, the added lines with their new line numbers. Deleted and binary files are dropped.

function unquote(p) {
  if (p.startsWith('"') && p.endsWith('"')) {
    try {
      return JSON.parse(p);
    } catch {
      return p.slice(1, -1);
    }
  }
  return p;
}

export function parseDiff(text) {
  const files = [];
  let cur = null;
  let inHunk = false;
  let n = 0;
  for (const raw of text.split("\n")) {
    if (raw.startsWith("diff --git ")) {
      inHunk = false;
      const m = /^diff --git "?a\/.*?"? "?b\/(.*?)"?$/.exec(raw);
      cur = { path: m ? m[1] : "", isNew: false, deleted: false, binary: false, added: [], total: 0 };
      files.push(cur);
      continue;
    }
    if (!cur) continue;
    if (raw.startsWith("@@")) {
      inHunk = true;
      const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
      n = m ? Number(m[1]) : 0;
      continue;
    }
    if (inHunk) {
      if (raw.startsWith("+")) {
        cur.added.push({ n, text: raw.slice(1).replace(/\r$/, "") });
        cur.total++;
        n++;
      }
      continue;
    }
    if (raw.startsWith("new file mode")) cur.isNew = true;
    else if (raw.startsWith("deleted file mode")) cur.deleted = true;
    else if (raw.startsWith("Binary files") || raw.startsWith("GIT binary patch")) cur.binary = true;
    else if (raw.startsWith("rename to ")) cur.path = unquote(raw.slice(10));
    else if (raw.startsWith("+++ ")) {
      const p = raw.slice(4);
      if (p === "/dev/null") cur.deleted = true;
      else cur.path = unquote(p).replace(/^b\//, "");
    }
  }
  return files.filter((f) => f.path && !f.deleted && !f.binary);
}
