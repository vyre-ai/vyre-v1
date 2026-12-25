// The list that opens after "@" in any 2.0 text box: people and agents, best guess first, arrows and Enter. Give it the box's root and the names; it writes the name in.
// Names are outside text: they are only ever set as textContent.

export interface AtName {
  id: string;
  name: string;
  kind: "person" | "agent";
}
/** One row after "/": it either writes `insert` into the box, or empties the box and does `run`. */
export interface SlashAction {
  name: string;
  hint: string;
  insert?: string;
  run?: () => void;
}

/** The actions that fit what is typed, when the box holds nothing but "/word". */
export function slashMatches(actions: readonly SlashAction[], text: string): SlashAction[] {
  const m = /^\/([^\s/]*)$/.exec(text);
  if (!m) return [];
  const want = (m[1] ?? "").toLowerCase();
  return actions.filter((a) => a.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(want))).slice(0, MOST);
}

export interface AtAt {
  start: number;
  q: string;
}

const MOST = 7;

/** The "@word" the cursor is at the end of; a "@" inside a word (an address) is not one. */
export function atQuery(text: string, caret: number): AtAt | null {
  const m = /(?:^|\s)@([^@\n]{0,40})$/.exec(text.slice(0, caret));
  if (!m) return null;
  const q = m[1] ?? "";
  return { start: caret - q.length - 1, q };
}

export function atMatches(names: readonly AtName[], q: string): AtName[] {
  const want = q.toLowerCase();
  const rank = (n: AtName): number => {
    const name = n.name.toLowerCase();
    if (name.startsWith(want)) return 0;
    return name.split(/\s+/).some((w) => w.startsWith(want)) ? 1 : 2;
  };
  return names
    .map((n) => ({ n, r: rank(n) }))
    .filter((x) => x.r < 2)
    .sort((a, b) => a.r - b.r)
    .slice(0, MOST)
    .map((x) => x.n);
}

/** A name typed or picked whole, then a space: the list is finished with it, also when a longer name starts the same way. */
export function atDone(names: readonly AtName[], q: string): boolean {
  return /\s$/.test(q) && names.some((n) => n.name.toLowerCase() === q.trim().toLowerCase());
}

export function atInsert(text: string, at: AtAt, name: string): { text: string; caret: number } {
  const after = text.slice(at.start + 1 + at.q.length);
  const word = `@${name}${after.startsWith(" ") ? "" : " "}`;
  return { text: text.slice(0, at.start) + word + after, caret: at.start + name.length + 2 };
}

/** From session.principals: everyone but me, without private and hidden agents (the server refuses a message that calls one). */
export function callable(all: unknown, me: string): AtName[] {
  if (!Array.isArray(all)) return [];
  const rows = all as { id?: unknown; name?: unknown; kind?: unknown; private?: unknown; hidden?: unknown }[];
  return rows.flatMap((p) =>
    typeof p.id === "string" && typeof p.name === "string" && (p.kind === "person" || p.kind === "agent") && p.id !== me && !p.private && !p.hidden
      ? [{ id: p.id, name: p.name, kind: p.kind }]
      : [],
  );
}

export type AtNames = (changed?: () => void) => readonly AtName[];

/** The names for the list, read now and again while the box is used, so a new agent or person is there. `changed` is called if the read brings other names. */
export function atNames(data: { get(q: string): Promise<unknown> }): AtNames {
  let names: AtName[] = [];
  let reading = false;
  let waiting: (() => void) | undefined;
  const read = (): void => {
    if (reading) return;
    reading = true;
    const none = (): null => null;
    void Promise.all([data.get("session.me").catch(none), data.get("session.principals").catch(none)]).then(([me, all]) => {
      const next = callable(all, (me as { id?: string } | null)?.id ?? "");
      reading = false;
      if (!next.length || JSON.stringify(next) === JSON.stringify(names)) return;
      names = next;
      waiting?.();
    });
  };
  read();
  return (changed) => {
    waiting = changed;
    read();
    return names;
  };
}

type Field = HTMLTextAreaElement | HTMLInputElement;

/**
 * Watches one root for typing in the boxes `isBox` picks out (a box may be redrawn: nothing is tied to one element). Returns the way to stop.
 */
export function atList(root: HTMLElement, isBox: (el: Element) => boolean, names: AtNames, slash?: () => readonly SlashAction[]): () => void {
  const doc = root.ownerDocument;
  let box: HTMLElement | null = null;
  let field: Field | null = null;
  let at: AtAt | null = null;
  let found: AtName[] = [];
  let acts: SlashAction[] = [];
  let sel = 0;

  function close(): void {
    box?.remove();
    box = null;
    at = null;
    found = [];
    acts = [];
  }
  const size = (): number => acts.length || found.length;
  function pick(i: number): void {
    const action = acts[i];
    if (action && field) {
      const into = field;
      close();
      into.value = action.insert ?? "";
      into.focus();
      into.setSelectionRange(into.value.length, into.value.length);
      into.dispatchEvent(new Event("input", { bubbles: true }));
      action.run?.();
      return;
    }
    const who = found[i];
    if (!who || !at || !field) return;
    const next = atInsert(field.value, at, who.name);
    const into = field;
    close();
    into.value = next.text;
    into.focus();
    into.setSelectionRange(next.caret, next.caret);
    // the surface keeps its own copy of the words: tell it, as typing would
    into.dispatchEvent(new Event("input", { bubbles: true }));
  }
  function draw(): void {
    if (!field) return;
    // a redraw of the surface takes the list off the page with everything else
    if (!box?.isConnected) {
      box = doc.createElement("div");
      box.setAttribute("role", "listbox");
      box.className = "v2-at";
      box.setAttribute("data-kept", "");
      (field.closest(".v2") ?? root).appendChild(box);
    }
    box.setAttribute("aria-label", acts.length ? "Actions" : "People and agents");
    const rows = acts.length ? acts.map((x) => ({ text: x.name, tail: x.hint })) : found.map((n) => ({ text: n.name, tail: n.kind === "agent" ? "Agent" : "Person" }));
    box.replaceChildren(
      ...rows.map((n, i) => {
        const row = doc.createElement("div");
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", String(i === sel));
        const name = doc.createElement("span");
        name.textContent = n.text;
        const kind = doc.createElement("span");
        kind.textContent = n.tail;
        row.append(name, kind);
        // before the box loses the cursor
        row.addEventListener("pointerdown", (e) => (e.preventDefault(), pick(i)));
        return row;
      }),
    );
    const r = field.getBoundingClientRect();
    box.style.left = `${Math.max(8, r.left)}px`;
    box.style.bottom = `${(doc.defaultView?.innerHeight ?? 0) - r.top + 8}px`;
  }

  const onInput = (e: Event): void => {
    const t = e.target as Element;
    if (!isBox(t)) return;
    field = t as Field;
    // the surface may have redrawn the box while handling this same keystroke: the list belongs to the one on screen
    if (!field.isConnected) field = (Array.from(root.querySelectorAll("textarea,input")).find(isBox) as Field | undefined) ?? field;
    const can = slash ? slashMatches(slash(), field.value) : [];
    if (can.length) {
      acts = can;
      found = [];
      sel = 0;
      return draw();
    }
    acts = [];
    show(names(() => field && doc.activeElement === field && show(names())));
  };
  const show = (known: readonly AtName[]): void => {
    if (!field) return;
    const q = atQuery(field.value, field.selectionStart ?? field.value.length);
    found = q && !atDone(known, q.q) ? atMatches(known, q.q) : [];
    if (!q || !found.length) return close();
    at = q;
    sel = 0;
    draw();
  };
  const onKey = (e: KeyboardEvent): void => {
    if (!box || e.target !== field || e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      sel = (sel + (e.key === "ArrowDown" ? 1 : size() - 1)) % size();
      draw();
    } else if (e.key === "Enter" || e.key === "Tab") pick(sel);
    else if (e.key === "Escape") close();
    else return;
    // the list took the key: the box does not send and the window does not close
    e.preventDefault();
    e.stopPropagation();
  };
  // a box that is redrawn is left too: a moment later the cursor is in the new one, with the same words, and the list goes on there
  const onLeave = (e: Event): void => {
    const left = e.target as Field;
    if (left !== field) return;
    queueMicrotask(() => {
      if (field !== left) return;
      const now = doc.activeElement;
      if (now === left && left.isConnected) return;
      if (box && !left.isConnected && now && isBox(now) && (now as Field).value === left.value) {
        field = now as Field;
        draw();
      } else close();
    });
  };
  root.addEventListener("input", onInput);
  root.addEventListener("keydown", onKey, true);
  root.addEventListener("focusout", onLeave);
  return () => {
    close();
    root.removeEventListener("input", onInput);
    root.removeEventListener("keydown", onKey, true);
    root.removeEventListener("focusout", onLeave);
  };
}
