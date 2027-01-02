// ctx.pickFile({ accept, multiple }): the one way a surface gets a file from the person. The host owns the file input; the surface never touches the page.
// It runs only on a person's gesture (a press or a key that is still fresh), and rejects without one, so a surface cannot open the picker on its own.
// Resolves the chosen files, or null when the person cancels.

export interface PickOptions {
  /** The kinds of file offered, as an input's accept list: ".lic,.txt", "image/*". */
  accept?: string;
  multiple?: boolean;
  /** Open the camera rather than a file list: "environment" is the back one, "user" the front. */
  capture?: "environment" | "user";
  /** A whole folder: every file in it, each saying where it was (webkitRelativePath). */
  folder?: boolean;
}
export type PickFile = (o?: PickOptions) => Promise<File[] | null>;

/** The part of the page this needs (a test gives it a fake). */
export interface PickEnv {
  /** True while a person's press or key is fresh enough to open a picker. */
  gesture(): boolean;
  create(): PickInput;
  attach(el: PickInput): void;
}
export interface PickInput {
  type: string;
  accept: string;
  multiple: boolean;
  /** Set only when the camera is asked for. */
  capture?: string;
  setAttribute?(name: string, value: string): void;
  hidden: boolean;
  files: ArrayLike<File> | null;
  click(): void;
  remove(): void;
  addEventListener(type: "change" | "cancel", fn: () => void): void;
}

export const NEEDS_GESTURE = "A file can be chosen only when a person asks for it.";
export const ALREADY_CHOOSING = "A file is already being chosen.";

export function browserEnv(): PickEnv {
  const g = globalThis as unknown as {
    document?: { createElement(t: string): unknown; body: { appendChild(e: unknown): void } };
    navigator?: { userActivation?: { isActive: boolean } };
  };
  return {
    gesture: () => g.navigator?.userActivation?.isActive === true,
    create: () => {
      if (!g.document) throw new Error("There is no page to choose a file in.");
      return g.document.createElement("input") as PickInput;
    },
    attach: (el) => g.document?.body.appendChild(el),
  };
}

export function createPickFile(env: PickEnv = browserEnv()): PickFile {
  let choosing = false;
  return (o = {}) =>
    new Promise<File[] | null>((resolve, reject) => {
      if (!env.gesture()) return reject(new Error(NEEDS_GESTURE));
      if (choosing) return reject(new Error(ALREADY_CHOOSING));
      choosing = true;
      const input = env.create();
      input.type = "file";
      input.accept = o.accept ?? "";
      input.multiple = o.multiple === true;
      if (o.capture) {
        if (input.setAttribute) input.setAttribute("capture", o.capture);
        else input.capture = o.capture;
      }
      if (o.folder) input.setAttribute?.("webkitdirectory", "");
      input.hidden = true;
      const done = (v: File[] | null): void => {
        choosing = false;
        input.remove();
        resolve(v);
      };
      input.addEventListener("change", () => done(input.files && input.files.length ? Array.from(input.files) : null));
      input.addEventListener("cancel", () => done(null));
      env.attach(input);
      input.click();
    });
}
