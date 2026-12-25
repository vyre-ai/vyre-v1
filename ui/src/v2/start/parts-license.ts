// The license step of the first run. It comes first, so before the AI key: a Space with no license, or a lapsed one, asks its owner or admin for the code.
// The server decides what a code or a file is worth and says why not in its own words; those are shown as they came. A code or a file is sent once and never drawn back.
import type { SurfaceCtx } from "../surface.ts";
import { esc as E } from "./esc.ts";

export interface LicenseStatus { state: "none" | "active" | "grace" | "lapsed" | "dev" | "free"; notice?: string; sends?: string }
export interface Who { roles?: string[]; permissions?: string[] }

export interface LicenseStep {
  open(): boolean;
  view(): string;
  click(a: string): void;
  typed(text: string): void;
}

/** The server's own shape of a code (host/src/license-activate.ts), and its own words for one that is not. */
const SHAPE = /^[A-Za-z0-9-]{16,64}$/;
const BAD_CODE = "That does not look like a license code. Check it and try again.";
const FILE_MAX = 16384;

/** Only someone who may change the server is asked. No answer about who this is: ask, and let the server refuse. */
function mayLicense(who: Who | null): boolean {
  if (!who) return true;
  if (who.permissions) return who.permissions.includes("server.update");
  return (who.roles ?? []).some((r) => /^(rol_)?(owner|admin)$/i.test(r));
}

export function makeLicense(c: {
  status: LicenseStatus | null;
  who: Who | null;
  ctx: () => SurfaceCtx;
  top: string;
  alive: () => boolean;
  /** Draw again, and put the cursor in the code field when asked. */
  draw: (focus?: boolean) => void;
}): LicenseStep {
  const st = c.status;
  let open = !!st && (st.state === "none" || st.state === "lapsed") && mayLicense(c.who);
  let code = "", err = "", offline = false, done = false;
  let busy: "" | "code" | "file" = "";

  const live = (): boolean => open && c.alive();
  function send(how: "code" | "file", name: string, input: unknown): void {
    busy = how;
    err = "";
    c.draw();
    c.ctx().data.act(name, input).then(
      () => { busy = ""; done = true; if (live()) c.draw(); },
      (e: { name?: string; code?: string; sentence?: string } | null) => {
        busy = "";
        const unchecked = e?.name === "NotAvailableError";
        if (unchecked || e?.code === "provider.network") offline = true;
        err = unchecked ? "Your code could not be checked. Try again, or add your license as a file." : e?.sentence || "That did not work. Try again.";
        if (live()) c.draw(how === "code");
      },
    );
  }
  function activate(): void {
    const typed = code.trim();
    if (busy || !typed) return;
    code = "";
    if (!SHAPE.test(typed)) { err = BAD_CODE; c.draw(true); return; }
    send("code", "start.license-activate", { code: typed });
  }
  async function chooseFile(): Promise<void> {
    const pick = c.ctx().pickFile;
    if (busy || !pick) return;
    try {
      const file = (await pick({ accept: ".lic,.txt" }))?.[0];
      if (!file || !live()) return;
      const text = file.size > FILE_MAX ? "" : await file.text();
      if (text.length < 2 || text.length > FILE_MAX) { err = "That is not a license file. Choose the one Vyre sent you."; c.draw(); return; }
      send("file", "start.license-install", { file: text });
    } catch {
      err = "That file could not be read. Try again.";
      if (live()) c.draw();
    }
  }

  const off = (is: boolean): string => (is ? " disabled" : "");
  function view(): string {
    const frame = (body: string): string => `<div class="sr-in mid">${c.top}<div class="sr-col">${body}</div></div>`;
    if (done) return frame('<h1 class="sr-one">Your license is active.</h1><div class="sr-act"><button class="sr-btn" data-a="lic-next">Continue</button></div>');
    const notice = st?.state === "lapsed" && st.notice ? st.notice : "Type the code Vyre sent you.";
    const file = !offline ? "" : `<p class="sr-g">If Vyre sent you a license file, use that instead.</p>${c.ctx().pickFile ? `<div class="sr-act"><button class="sr-btn2" data-a="lic-file"${off(!!busy)}>${busy === "file" ? "Checking the file" : "Choose a license file"}</button></div>` : ""}`;
    return frame(`<h1 class="sr-one">Enter your license code.</h1><p class="sr-g">${E(notice)}</p>
      <div class="sr-fld"><input data-k="lcode" type="password" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="License code" aria-label="License code" value=""><button class="sr-btn" data-a="lic-go"${off(!!busy)}>${busy === "code" ? "Activating" : "Activate"}</button></div>
      ${err ? `<p class="sr-g" role="alert">${E(err)}</p>` : ""}${file}
      <div class="sr-act"><button class="sr-w q" data-a="lic-later">Later</button></div>${st?.sends ? `<p class="sr-g">${E(st.sends)}</p>` : ""}`);
  }

  return {
    open: () => open,
    view,
    typed: (text) => { code = text; },
    click(a) {
      if (a === "lic-go") activate();
      else if (a === "lic-file") void chooseFile();
      else if (a === "lic-later" || a === "lic-next") { open = false; c.draw(); }
    },
  };
}
