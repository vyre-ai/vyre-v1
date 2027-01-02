// Forms: the list, one form (name, questions, publish, link), and a new one. All state is inside mount().
import { wirePick } from "../pick.ts";
import { designer } from "./design.ts";
import { entries } from "./entries.ts";
import { linkOrigin } from "../sign/draft.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import { askedFields, fieldsToSend, heldTask, sameAsks, wholeLink } from "./model.ts";
import type { Asked, Form, FormList, FormOne, Published, Question, RecordType } from "./queries.ts";
import { formHtml, listHtml, newHtml, rowsHtml } from "./views.ts";
import type { NewKind, Note } from "./views.ts";
import { bookingInput, saveForm } from "./writes.ts";
import { copyLink, NO_LINK, refusal, WAITING } from "./share.ts";
import type { Links } from "./share.ts";

export function mount(el: HTMLElement, ctx0: SurfaceCtx): Surface {
  let ctx = ctx0;
  let gone = false;
  let screen: "list" | "form" | "new" = "list";
  /** counts the screens: an answer that arrives after the person has moved on is not drawn over the next one */
  let at = 0;
  let list: FormList | null | undefined;
  let listFailed = false;
  let types: RecordType[] = [];
  let typesFailed = false;
  let find = "";
  let openId = "";
  let form: Form | null = null;
  let formFailed = false;
  let before: Asked[] = [];
  let questions: Question[] | null = null;
  let asked = new Set<string>();
  let name = "";
  let type = "";
  let kind: NewKind = "public";
  let length = 30;
  let buffer = 0;
  const design = designer();
  const came = entries(() => draw());
  let link: Links | null = null;
  let notes: Note[] = [];
  let busy = false;
  let asking = false;
  let key = "";
  let made = 0;
  const ac = new AbortController();
  el.classList.add("v2", "v2-forms");

  const dirty = (): boolean => !!form && (name.trim() !== form.name || !sameAsks(before, asked) || design.dirty());
  const ruleFields = (): Question[] => (questions ?? []).filter((q) => asked.has(q.key));

  const body = (): string => {
    if (screen === "new") return newHtml({ types, typesFailed, name, type, kind, length, buffer, questions, asked, busy, notes });
    if (screen === "form") return formHtml({ form, failed: formFailed, types, name, questions, before, asked, dirty: dirty(), busy, notes, link, design: design.html(form?.kind === "booking" ? [] : ruleFields()), entries: came.html(ctx.now()), asking });
    return listHtml({ list, failed: listFailed, types, find, notes });
  };

  const find1 = (a: string, id?: string): HTMLElement | undefined =>
    Array.from(el.querySelectorAll<HTMLElement>("[data-a]")).find((x) => x.dataset["a"] === a && (id === undefined || x.dataset["id"] === id));

  const draw = (): void => {
    if (gone) return;
    el.dataset["theme"] = ctx.theme;
    const active = el.ownerDocument?.activeElement as HTMLInputElement | null | undefined;
    const had = active && el.contains(active) ? { a: active.dataset["a"] ?? "", id: active.dataset["id"], from: active.selectionStart, to: active.selectionEnd } : null;
    const top = el.scrollTop;
    el.innerHTML = `<div class="fm">${body()}</div>`; // standard-ok: every value from data goes through esc() in views.ts
    el.scrollTop = top;
    if (!had) return;
    const next = find1(had.a, had.id) as HTMLInputElement | undefined;
    next?.focus({ preventScroll: true });
    if (next && typeof had.from === "number") next.setSelectionRange(had.from, had.to);
  };

  const readList = async (): Promise<void> => {
    try {
      const got = (await ctx.data.get("forms.list")) as FormList | null;
      list = got;
      listFailed = false;
    } catch {
      listFailed = list === undefined;
    }
    draw();
  };

  const readTypes = async (): Promise<void> => {
    try {
      types = ((await ctx.data.get("forms.types")) as RecordType[] | null) ?? [];
      typesFailed = false;
    } catch {
      typesFailed = true;
    }
    draw();
  };

  const readQuestions = async (recordType: string): Promise<void> => {
    const mine = at;
    questions = null;
    try {
      const got = (await ctx.data.get("forms.fields", { type: recordType })) as Question[] | null;
      if (mine !== at || (screen === "new" && recordType !== type)) return;
      questions = got ?? [];
    } catch (e) {
      if (mine !== at) return;
      questions = [];
      notes = [...notes, refusal(e)];
    }
    draw();
  };

  /** Read the open form again. `keep`: what the person typed and ticked stays (a save that waits). */
  const readForm = async (keep = false): Promise<void> => {
    const mine = at;
    try {
      const got = (await ctx.data.get("forms.get", { formId: openId })) as FormOne | null;
      if (mine !== at) return;
      if (!got) throw new Error("gone");
      form = got.form;
      before = got.fields;
      if (!keep) {
        name = got.form.name;
        asked = askedFields(got.fields);
        design.load(got);
      }
      formFailed = false;
      void came.read(ctx, got.form);
      draw();
      if (!questions) await readQuestions(got.form.recordType);
    } catch {
      if (mine !== at) return;
      formFailed = !form;
      draw();
    }
  };

  const go = (to: "list" | "form" | "new", id = ""): void => {
    const from = openId;
    at++;
    screen = to;
    openId = id;
    form = null;
    formFailed = false;
    before = [];
    questions = null;
    asked = new Set();
    name = "";
    type = "";
    kind = "public";
    link = null;
    design.clear();
    came.clear();
    notes = [];
    busy = false;
    asking = false;
    key = "";
    draw();
    if (to === "list") {
      (from ? find1("open", from) : find1("new"))?.focus();
      void readList();
    } else {
      find1("back")?.focus();
      if (to === "form") void readForm();
    }
    el.scrollTop = 0;
  };

  /** One write at a time; a press while one is under way does nothing. */
  const write = async (work: (mine: number) => Promise<void>): Promise<void> => {
    if (busy) return;
    busy = true;
    notes = [];
    const mine = at;
    draw();
    try {
      await work(mine);
    } catch (e) {
      if (mine === at) notes = [...notes, refusal(e)];
    }
    if (mine === at) {
      busy = false;
      draw();
    }
  };

  const save = (): void => {
    if (!form || !dirty()) return;
    const id = form.formId;
    const newName = name.trim();
    if (!newName) {
      notes = [{ text: "Give the form a name.", bad: true }];
      return draw();
    }
    const renamed = newName !== form.name;
    const changed = !sameAsks(before, asked);
    const fields = fieldsToSend(before, asked);
    void write(async (mine) => {
      const said = await saveForm(ctx, id, { name: renamed ? newName : null, fields: changed ? fields : null, design });
      if (mine !== at) return;
      notes = said.length ? said : [{ text: "Saved." }];
      await readForm(said.length > 0);
    });
  };

  const publish = (): void => {
    if (!form || dirty()) return;
    const id = form.formId;
    void write(async (mine) => {
      const out = await ctx.data.act("forms.publish", { formId: id });
      if (mine !== at) return;
      const task = heldTask(out);
      if (task) return void (notes = [{ text: `Publishing ${WAITING}`, task }]);
      link = wholeLink(out as Published, linkOrigin());
      notes = [{ text: link ? "The form is live." : `The form is live. ${NO_LINK}` }];
      await readForm();
    });
  };

  const unpublish = (): void => {
    if (!form) return;
    const id = form.formId;
    void write(async (mine) => {
      const task = heldTask(await ctx.data.act("forms.unpublish", { formId: id }));
      if (mine !== at) return;
      if (task) return void (notes = [{ text: `Unpublishing ${WAITING}`, task }]);
      link = null;
      notes = [{ text: "The form is closed. Its link takes no more answers." }];
      await readForm(true);
    });
  };

  const ask = (on: boolean): void => {
    asking = on;
    draw();
    find1(on ? "delno" : "del")?.focus();
  };

  const remove = (): void => {
    if (!form) return;
    const { formId: id, name: was } = form;
    void write(async (mine) => {
      const task = heldTask(await ctx.data.act("forms.delete", { formId: id }));
      if (mine !== at) return;
      asking = false;
      if (task) return void (notes = [{ text: `Deleting ${WAITING}`, task }]);
      if (list) list = { ...list, forms: list.forms.filter((f) => f.formId !== id), ...(list.total ? { total: list.total - 1 } : {}) };
      go("list");
      notes = [{ text: `${was} is deleted.` }];
      draw();
      find1("new")?.focus();
    });
  };

  const copy = (what: "link" | "embed"): void => {
    if (!form || busy) return;
    // started in the press itself, before anything is drawn (Safari)
    const going = copyLink(ctx, form.formId, what, link);
    void write(async (mine) => {
      const done = await going;
      if (mine !== at) return;
      link = done.link;
      notes = [done.note];
    });
  };

  const create = (): void => {
    if (busy) return;
    const title = name.trim();
    const problem = !title ? "Give the form a name." : !type ? "Choose what the answers become." : "";
    if (problem) {
      notes = [{ text: problem, bad: true }];
      return draw();
    }
    const fields: Asked[] = [...asked].map((field) => ({ field, mode: "ask" }));
    // the same words asked again carry the same key, so a second try never makes a second form
    key ||= `form-${ctx.now()}-${++made}`;
    void write(async (mine) => {
      const out =
        kind === "booking"
          ? await ctx.data.act("forms.booking_create", await bookingInput(ctx, { name: title, recordType: type, lengthMinutes: length, bufferMinutes: buffer, idempotencyKey: key }))
          : await ctx.data.act("forms.create", { name: title, recordType: type, kind, idempotencyKey: key });
      if (mine !== at) return;
      const task = heldTask(out);
      if (task) return void (notes = [{ text: `Making the form ${WAITING}`, task }]);
      const { formId } = (out as { form: Form }).form;
      let said: Note[] = [{ text: "The form is made. Publish it when you are ready." }];
      if (fields.length && kind !== "booking") {
        try {
          const wait = heldTask(await ctx.data.act("forms.fields_set", { formId, fields }));
          if (wait) said = [{ text: `The form is made. Its questions are waiting for a yes before they are added.`, task: wait }];
        } catch (e) {
          said = [{ text: "The form is made, but its questions were not saved.", bad: true }, refusal(e)];
        }
      }
      if (mine !== at) return;
      const kept = asked;
      go("form", formId);
      notes = said;
      asked = kept;
      name = title;
      await readForm(true);
    });
  };

  const actions: Record<string, (id: string) => void> = {
    open: (id) => go("form", id),
    new: () => {
      go("new");
      void readTypes();
    },
    back: () => go("list"),
    retry: () => {
      if (screen === "form") return void readForm();
      if (screen === "new") return void readTypes();
      listFailed = false;
      list = undefined;
      draw();
      void readList();
    },
    ask: (id) => {
      if (busy) return;
      if (!asked.delete(id)) asked.add(id);
      key = "";
      draw();
    },
    kind: (id) => {
      kind = id === "survey" || id === "booking" ? id : "public";
      key = "";
      draw();
    },
    addrule: () => {
      design.addRule(ruleFields());
      draw();
    },
    droprule: (id) => {
      design.dropRule(Number(id));
      draw();
    },
    rows: () => came.retry(ctx),
    morerows: () => came.more(ctx),
    entry: (id) => {
      if (form) ctx.onOpen({ kind: "data", id: `${form.recordType}~${id}` });
    },
    save,
    publish,
    unpublish,
    del: () => ask(true),
    delno: () => ask(false),
    delyes: remove,
    create,
    copylink: () => copy("link"),
    copyembed: () => copy("embed"),
    task: (id) => ctx.onOpen(id ? { kind: "task", id } : { kind: "tasks" }),
  };

  el.addEventListener(
    "click",
    (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>("[data-a]");
      const a = b?.dataset["a"];
      if (b && a && Object.prototype.hasOwnProperty.call(actions, a)) actions[a]!(b.dataset["id"] ?? "");
    },
    { signal: ac.signal },
  );

  const buttons = (): void => {
    find1("save")?.setAttribute("aria-disabled", String(busy || !dirty()));
    find1("publish")?.setAttribute("aria-disabled", String(busy || dirty()));
  };

  const typed = (e: Event): void => {
    const box = e.target as HTMLInputElement;
    const which = box.dataset["in"];
    if (which === "find") {
      find = box.value;
      const rows = el.querySelector<HTMLElement>("[data-list]");
      if (rows) rows.innerHTML = rowsHtml(list?.forms ?? [], types, find); // standard-ok: every value from data goes through esc() in views.ts
      else draw();
    } else if (which === "length" || which === "buffer") {
      if (which === "length") length = Number(box.value);
      else buffer = Number(box.value);
      key = "";
    } else if (which?.startsWith("d:")) {
      if (design.input(which.slice(2), box.value, box)) draw();
      else buttons();
    } else if (which === "name" && box.value !== name) {
      name = box.value;
      key = "";
      // the box is left alone while it is typed in; only the buttons that depend on it change
      if (screen === "form") buttons();
    } else if (which === "type" && box.value !== type) {
      type = box.value;
      key = "";
      asked = new Set();
      questions = null;
      draw();
      if (type) void readQuestions(type);
    }
  };
  wirePick(el, ac.signal);
  el.addEventListener("input", typed, { signal: ac.signal });
  el.addEventListener("change", typed, { signal: ac.signal });

  el.addEventListener(
    "keydown",
    (e) => {
      if ((e as KeyboardEvent).key !== "Escape" || screen === "list") return;
      e.preventDefault();
      if (asking) return ask(false);
      go("list");
    },
    { signal: ac.signal },
  );

  const off = ctx.data.watch("forms.list", undefined, (v) => {
    if (!v) return;
    list = v as FormList;
    listFailed = false;
    if (screen === "list") draw();
  });
  draw();
  void readList();
  void readTypes();
  if (ctx.id) go("form", ctx.id);
  return {
    update(next: SurfaceCtx): void {
      const moved = next.id !== ctx.id;
      ctx = next;
      if (moved) go(next.id ? "form" : "list", next.id ?? "");
      else draw();
    },
    unmount(): void {
      gone = true;
      ac.abort();
      off();
      el.innerHTML = "";
    },
  };
}
