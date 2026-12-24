// A page element for tests: enough of the DOM for a surface that sets innerHTML and listens for one delegated click.
// No library, no browser. A press builds the target the surface asks for with closest("[data-a]").
type Fn = (e: unknown) => void;
export class FakeEl {
  innerHTML = "";
  clientWidth = 900;
  scrollTop = 0;
  isConnected = true;
  private cls = new Set<string>();
  private on = new Map<string, Fn[]>();
  classList = {
    add: (c: string) => { this.cls.add(c); },
    remove: (c: string) => { this.cls.delete(c); },
    toggle: (c: string, force?: boolean) => { if (force === undefined ? !this.cls.has(c) : force) this.cls.add(c); else this.cls.delete(c); },
    contains: (c: string) => this.cls.has(c),
  };
  addEventListener(t: string, f: Fn) { this.on.set(t, [...(this.on.get(t) ?? []), f]); }
  removeEventListener(t: string, f: Fn) { this.on.set(t, (this.on.get(t) ?? []).filter((x) => x !== f)); }
  listeners(t: string) { return (this.on.get(t) ?? []).length; }
  /** Press the button that carries data-a="a" and data-id="id" */
  press(a: string, id?: string, v?: string) {
    const dataset: Record<string, string | undefined> = { a, id, v };
    for (const f of this.on.get("click") ?? []) f({ target: { closest: (s: string) => (s === "[data-a]" ? { dataset } : null) } });
  }
  /** Press a button by its whole data set, such as { a: "addkey", w: "OpenAI" } */
  pressData(dataset: Record<string, string | undefined>) {
    for (const f of this.on.get("click") ?? []) f({ target: { closest: (s: string) => (s === "[data-a]" ? { dataset } : null) } });
  }
  /** Type into a box, named by its data set */
  type(dataset: Record<string, string>, value: string) { for (const f of this.on.get("input") ?? []) f({ target: { dataset, value } }); }
  /** Type into the one composer is the shell's job; a key press goes to the page */
  key(key: string) { for (const f of this.on.get("keydown") ?? []) f({ key, target: { closest: () => null } }); }
  /** Whether a pressable thing with this action (and id) is on the page */
  has(a: string, id?: string) { return this.innerHTML.includes(`data-a="${a}"`) && (id === undefined || new RegExp(`data-a="${a}"[^>]*data-id="${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).test(this.innerHTML)); }
  get text() { return this.innerHTML.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").replace(/\s+([,.;:])/g, "$1"); }
}
/** Lets every promise the surface started finish: the sample provider answers by promises only, so microtask turns are enough */
export const flush = async () => { for (let i = 0; i < 300; i++) await Promise.resolve(); };
