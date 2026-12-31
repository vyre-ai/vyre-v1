// Seam wiring at boot (rulings 31 and 32): every setter or configure function a module exports through `hostSeams` is called with the host driver registered under the same name.
// The built-in registry builds the Google, Microsoft, IMAP and sources seams from the Vault; the daemon adds the drivers that need its own state (push, event log reader, dispatcher)
// through `SeamDeps.drivers`. A setter nobody has a driver for is not ignored and not a boot failure: it is listed in `missing`, and the daemon reports it in health.
// Host never imports a module (layer rule, and boundaries.ts rejects a non-literal import()), so the three registration functions arrive as arguments: the daemon passes
// setGoogleHost and setImapSecretResolver from the module files it already imports for the loader, a test passes fakes. A setter that is not given (the Microsoft module is not in the
// tree yet) leaves that seam "absent"; it is reported in the result, not a boot failure.
import { createComputersHost } from "./computers-host.ts";
import type { TerminalHostSeamShape } from "./terminal-host.ts";
import type { ComputersHostDeps, ComputersHostSeam } from "./computers-host.ts";
import { createDocumentsHost } from "./documents-pdf.ts";
import { createDropboxHost } from "./dropbox.ts";
import type { DropboxHostSeam } from "./dropbox.ts";
import { createEngineHost } from "./engine.ts";
import type { EngineHostDeps, EngineHostSeam, EngineInvoke, EngineSessionPorts } from "./engine.ts";
import { createGoogleHost } from "./google.ts";
import type { GoogleHostSeam, GoogleSeamDeps } from "./google.ts";
import { createImapSecretResolver } from "./imap.ts";
import type { ImapSecretResolver } from "./imap.ts";
import { createMailgunHost, createResendHost } from "./mail-providers.ts";
import type { MailgunHostSeam, ResendHostSeam } from "./mail-providers.ts";
import { createCiHost } from "./ci.ts";
import type { GithubTickets } from "./github-tickets.ts";
import type { OwnGit } from "./own-git.ts";
import type { CiHostSeam } from "./ci.ts";
import { createGithubHost, createStripeHost, createTwilioHost, createZoomHost } from "./comms.ts";
import type { GithubHostSeam, StripeHostSeam, TwilioHostSeam, ZoomHostSeam } from "./comms.ts";
import type { FillerPort } from "./filler.ts";
import { createMsHost } from "./microsoft.ts";
import { createPluginsHost } from "./plugins.ts";
import { createSourcesSecretResolver } from "./sources.ts";
import type { SourcesSecretResolver } from "./sources.ts";
import type { MsHostSeam, MsSeamDeps } from "./microsoft.ts";
import { createTalkHost } from "./talk.ts";
import type { TalkHostSeam } from "./talk.ts";
import type { FetchedResponse, SeamFetch, SpaceBlobs, SpaceFiles, SpaceMembers, VaultPort } from "./ports.ts";

export { createDocumentsHost, createGithubHost, createStripeHost, createTwilioHost, createZoomHost };
export type { GithubHostSeam, StripeHostSeam, TwilioHostSeam, ZoomHostSeam, FillerPort };
export {
  createComputersHost,
  createDropboxHost,
  createEngineHost,
  createGoogleHost,
  createImapSecretResolver,
  createMailgunHost,
  createMsHost,
  createResendHost,
  createSourcesSecretResolver,
};
export type {
  ComputersHostDeps,
  ComputersHostSeam,
  DropboxHostSeam,
  EngineHostDeps,
  EngineHostSeam,
  EngineInvoke,
  EngineSessionPorts,
  FetchedResponse,
  GoogleHostSeam,
  MailgunHostSeam,
  ResendHostSeam,
  GoogleSeamDeps,
  ImapSecretResolver,
  MsHostSeam,
  SourcesSecretResolver,
  MsSeamDeps,
  SeamFetch,
  SpaceBlobs,
  SpaceFiles,
  SpaceMembers,
  VaultPort,
};

/** Every host driver is built from the same deps; a driver may return anything the setter accepts (a seam object, a function, a config). */
export type SeamDriver = (d: SeamDriverDeps) => unknown;
export interface SeamDriverDeps extends SeamDeps {
  fetch: SeamFetch;
  /** the {vault, fetch, files, blobs, members} bundle the connector seams are built from */
  common: GoogleSeamDeps & MsSeamDeps;
}

/**
 * A setter or configure function a module exports in `hostSeams`. The known names are typed; any other name (ruling 32: a module's own `configureX`) is accepted and
 * matched to a driver by name at boot.
 */
export interface SeamSetters {
  /** the engine runtime's host half: a way to run capabilities for a person, and the session opener's ports (P-L2_23) */
  setEngineHost?: ((h: EngineHostSeam | null) => void) | undefined;
  /** the agent computers' machine: Docker socket, image and the agents' Files folders */
  setComputerHost?: ((h: ComputersHostSeam | null) => void) | undefined;
  /** this machine's terminals (tmux, or a plain shell where it is missing) and where a person's turn runs */
  setTerminalHost?: ((h: TerminalHostSeamShape | null) => void) | undefined;
  setGoogleHost?: ((h: GoogleHostSeam | null) => void) | undefined;
  setMsHost?: ((h: MsHostSeam | null) => void) | undefined;
  setImapSecretResolver?: ((fn: ImapSecretResolver | null) => void) | undefined;
  /** a Space file's bytes for an email attachment the mail module sends over SMTP */
  setMailFileBytes?:
    | ((
        fn:
          | ((
              ctx: { space: string; trace: { traceId: string } },
              fileId: string,
            ) => Promise<{ name: string; mime: string; bytes: Uint8Array }>)
          | null,
      ) => void)
    | undefined;
  /** the sources module's deps.secret: webhook signing secrets from the Vault */
  setSourcesSecretResolver?: ((fn: SourcesSecretResolver | null) => void) | undefined;
  /** the Space sending backends (P-L5_05): key, files, downloads; Mailgun also uploads and the public address */
  setResendHost?: ((h: ResendHostSeam | null) => void) | undefined;
  setMailgunHost?: ((h: MailgunHostSeam | null) => void) | undefined;
  /** Stripe, Twilio and GitHub (P-L5_LIVE): the keys, the downloads, the App JWT and the filler handle */
  setStripeHost?: ((h: StripeHostSeam | null) => void) | undefined;
  setTwilioHost?: ((h: TwilioHostSeam | null) => void) | undefined;
  setGithubHost?: ((h: GithubHostSeam | null) => void) | undefined;
  setZoomHost?: ((h: ZoomHostSeam | null) => void) | undefined;
  /** the CI runners (l-ci-runners): the Space's cloud key from the Vault, used for one call to the provider's API */
  setCiHost?: ((h: CiHostSeam | null) => void) | undefined;
  /** Dropbox as a file source (live folders L3): the app key and secret, sign-in and refresh, uploads and downloads */
  setDropboxHost?: ((h: DropboxHostSeam | null) => void) | undefined;
  /** Talk: the provider's grant, with the key read from the Vault at the last moment */
  setTalkHost?: ((h: TalkHostSeam | null) => void) | undefined;
  [name: string]: ((driver: never) => void) | undefined;
}

export interface SeamDeps {
  vault: VaultPort;
  fetch?: SeamFetch;
  files: SpaceFiles;
  blobs: SpaceBlobs;
  members: SpaceMembers;
  /** the Space the Vault is read for (the sources seam is fixed to it) */
  space: string;
  /** the address people reach this Space at, for Mailgun's inbound route; omitted: that call answers unavailable */
  publicUrl?: ((space: string) => Promise<string>) | undefined;
  /** drivers by setter name, added to (and overriding) the built-in registry: the daemon supplies the ones that need its own state */
  drivers?: Record<string, SeamDriver>;
  /** the host's own calls into modules, as the host service (hooks.call); lets the GitHub seam save a person's Mine item */
  hostCall?: ((name: string, input: unknown) => Promise<unknown>) | undefined;
  /** what connecting GitHub and signing in with GitHub hand each other */
  githubTickets?: GithubTickets | undefined;
  /** the GitHub sign-in the git of this computer already has, for its one person */
  ownGit?: OwnGit | undefined;
  /** the default Vyre GitHub app (VYRE_GH_OAUTH_CLIENT_ID and _SECRET in the server's environment), for a person's own GitHub when the Space has no app of its own */
  defaultGithubApp?: (() => { clientId: string; clientSecret: string } | null) | undefined;
  /** holds a GitHub installation token behind a handle until the Vault filler delivers it to git; omitted: GitHub cannot hand git a token */
  filler?: FillerPort | undefined;
  /** which module exported each setter, for the report of what is missing */
  owners?: ReadonlyMap<string, string>;
}

export type SeamState = "wired" | "absent";
export interface MissingDriver {
  setter: string;
  module?: string;
  reason: string;
}
export interface WiredSeams {
  /** the four connector seams, kept for the callers that read them by name */
  state: {
    google: SeamState;
    microsoft: SeamState;
    imap: SeamState;
    sources: SeamState;
    resend: SeamState;
    mailgun: SeamState;
  };
  /** every setter that was called with its driver */
  wired: string[];
  /** every setter that was exported but could not be given a driver (none registered, or the driver threw), with the module that offered it */
  missing: MissingDriver[];
  /** Take every seam back out (shutdown, tests). */
  unwire(): void;
  /** This daemon's driver is still the one the module holds (a later daemon in the same process has not wired over it). */
  owns(setter: string): boolean;
}

export const defaultFetch: SeamFetch = async (url, init) => {
  // a token request or a bearer download never follows a redirect off the listed host, so redirects are errors here
  const r = await globalThis.fetch(url, {
    ...(init?.method ? { method: init.method } : {}),
    ...(init?.headers ? { headers: init.headers } : {}),
    ...(init?.body !== undefined ? { body: init.body } : {}),
    redirect: "error",
  } as never);
  return { status: r.status, text: () => r.text(), arrayBuffer: () => r.arrayBuffer() };
};

/** The drivers the host builds from the Vault and the Space ports alone. */
export const BUILTIN_DRIVERS: Readonly<Record<string, SeamDriver>> = Object.freeze({
  setGoogleHost: (d: SeamDriverDeps) => createGoogleHost({ ...d.common, publicUrl: d.publicUrl }),
  setMsHost: (d: SeamDriverDeps) => createMsHost({ ...d.common, publicUrl: d.publicUrl }),
  setImapSecretResolver: (d: SeamDriverDeps) => createImapSecretResolver(d.vault),
  setMailFileBytes: (d: SeamDriverDeps) => (ctx: { space: string }, fileId: string) => d.files.read(ctx.space, fileId),
  setSourcesSecretResolver: (d: SeamDriverDeps) => createSourcesSecretResolver(d.vault, d.space),
  setResendHost: (d: SeamDriverDeps) =>
    createResendHost({ vault: d.vault, fetch: d.fetch, files: d.files, blobs: d.blobs, publicUrl: d.publicUrl }),
  setMailgunHost: (d: SeamDriverDeps) =>
    createMailgunHost({ vault: d.vault, fetch: d.fetch, files: d.files, blobs: d.blobs, publicUrl: d.publicUrl }),
  setStripeHost: (d: SeamDriverDeps) => createStripeHost({ vault: d.vault }),
  setTwilioHost: (d: SeamDriverDeps) =>
    createTwilioHost({ vault: d.vault, fetch: d.fetch, blobs: d.blobs, publicUrl: d.publicUrl }),
  setCiHost: (d: SeamDriverDeps) => createCiHost({ vault: d.vault, fetch: d.fetch }),
  setZoomHost: (d: SeamDriverDeps) => createZoomHost({ vault: d.vault, fetch: d.fetch, blobs: d.blobs }),
  setDropboxHost: (d: SeamDriverDeps) =>
    createDropboxHost({ vault: d.vault, fetch: d.fetch, files: d.files, blobs: d.blobs, publicUrl: d.publicUrl }),
  setTalkHost: (d: SeamDriverDeps) => createTalkHost({ vault: d.vault, fetch: d.fetch }),
  /** Word to PDF for the documents module: LibreOffice where this machine has it, nothing where it does not */
  configureDocuments: () => createDocumentsHost(),
  setPluginsHost: (d: SeamDriverDeps) =>
    createPluginsHost({
      fetch: d.fetch,
      ...(d.filler ? { fillToken: (h: string) => d.filler!.fill(h, { kind: "git_clone", ref: h }, Date.now()) } : {}),
    }),
  setGithubHost: (d: SeamDriverDeps) =>
    createGithubHost({
      vault: d.vault,
      fetch: d.fetch,
      blobs: d.blobs,
      filler: d.filler,
      publicUrl: d.publicUrl,
      hostCall: d.hostCall,
      defaultApp: d.defaultGithubApp,
      tickets: d.githubTickets,
      ownGit: d.ownGit,
    }),
});

const LEGACY: Readonly<Record<string, keyof WiredSeams["state"]>> = Object.freeze({
  setGoogleHost: "google",
  setMsHost: "microsoft",
  setImapSecretResolver: "imap",
  setSourcesSecretResolver: "sources",
  setResendHost: "resend",
  setMailgunHost: "mailgun",
});

/** What the notifications module hands the transport (the structural subset of its PushMessage). */
export interface PushSendMessage {
  device: string;
  platform: string;
  token: string;
  /** the key an iPhone made for this server; the words are locked with it */
  key?: string;
  /** the notification this is about */
  id?: string;
  /** the only text of a push */
  title: string;
  deepLink: string;
  tag: string;
  category?: "needs_you";
  actions?: { key: string; cap: string }[];
}
/**
 * The push transport the notifications module sends through (spec 2.24, ARCH 7.11). The host owns the choice of transport; with none configured every send throws, which the module
 * records as "not pushed" while the row still lands in the app.
 */
export interface PushTransportDeps {
  /** the real APNs/FCM sender; omitted until the push keys are in the Vault */
  send?: (msg: PushSendMessage) => Promise<"ok" | "gone">;
  /** the push service and this server's public key, for a phone to take its ticket; omitted: no push service is set */
  service?: { url: string; server: string };
  /** milliseconds since the person last used a computer; omitted: unknown */
  computerIdleMs?: (person: string) => Promise<number | undefined>;
  /** whether this device still has a live session of this person; a throw means it cannot be told */
  signedIn?: (person: string, device: string) => Promise<boolean>;
  /** the Space's display name for the push title; omitted: the Space id */
  spaceName?: (space: string) => Promise<string | undefined> | string | undefined;
  /** the email transport (seams/notify-mail.ts in a daemon): answers what became of it; "sent" only when it went out */
  email?: (msg: {
    to: string;
    subject: string;
    line: string;
    open: { kind: string; id: string };
    key?: string;
  }) => Promise<void | "sent" | "no_mailbox" | "no_address" | "suppressed" | "held">;
  /** an email the module gave up on after its tries: the host says so to admins */
  gaveUp?: (msg: { to: string; kind: string }) => Promise<void>;
}
export interface PushPortSeam extends Omit<PushTransportDeps, "send"> {
  send(msg: PushSendMessage): Promise<"ok" | "gone">;
}
export function createPushPort(deps: PushTransportDeps = {}): PushPortSeam {
  return {
    send: (msg) =>
      deps.send ? deps.send(msg) : Promise.reject(new Error("No push transport is configured on this server.")),
    ...(deps.service ? { service: deps.service } : {}),
    ...(deps.computerIdleMs ? { computerIdleMs: deps.computerIdleMs } : {}),
    ...(deps.signedIn ? { signedIn: deps.signedIn } : {}),
    ...(deps.spaceName ? { spaceName: deps.spaceName } : {}),
    ...(deps.email ? { email: deps.email } : {}),
    ...(deps.gaveUp ? { gaveUp: deps.gaveUp } : {}),
  };
}

/** Which daemon wired each module setter last. A module's seam is one value per process, so where two daemons share a process (the tests that boot two computers of one Personal Space)
 *  the one that stops first must not unwire what the other wired after it; a daemon only ever clears a seam it still holds. One daemon per process (every install) is unaffected. */
const holders = new Map<string, symbol>();
/** Every daemon still wired to a setter, oldest first, with the driver it gave. When the newest one stops, the one before it is handed its own driver back: the module's seam is one value per process,
 *  and the later daemon's wiring replaced the earlier one's, so without this the earlier daemon was left with nothing (a records.create answering "no type" for a type schema.apply had just made). */
const stacks = new Map<string, Array<{ me: symbol; driver: unknown }>>();

export function wireSeams(setters: SeamSetters, deps: SeamDeps): WiredSeams {
  const me = Symbol("daemon");
  const fetch = deps.fetch ?? defaultFetch;
  const common = { vault: deps.vault, fetch, files: deps.files, blobs: deps.blobs, members: deps.members };
  const driverDeps: SeamDriverDeps = { ...deps, fetch, common };
  const registry: Record<string, SeamDriver> = { ...BUILTIN_DRIVERS, ...(deps.drivers ?? {}) };
  const state: WiredSeams["state"] = {
    google: "absent",
    microsoft: "absent",
    imap: "absent",
    sources: "absent",
    resend: "absent",
    mailgun: "absent",
  };
  const wired: string[] = [];
  const missing: MissingDriver[] = [];
  const called: ((driver: unknown) => void)[] = [];
  const names: string[] = [];
  const drivers: unknown[] = [];
  for (const [name, fn] of Object.entries(setters)) {
    if (typeof fn !== "function") continue;
    const module = deps.owners?.get(name);
    const where = module ? { module } : {};
    const make = registry[name];
    if (!make) {
      missing.push({ setter: name, ...where, reason: "The host has no driver registered under this name." });
      continue;
    }
    const set = fn as (driver: unknown) => void;
    let driver: unknown;
    try {
      driver = make(driverDeps);
      set(driver);
    } catch (e) {
      missing.push({
        setter: name,
        ...where,
        reason: `The driver failed: ${e instanceof Error ? e.message : String(e)}`,
      });
      continue;
    }
    wired.push(name);
    called.push(set);
    names.push(name);
    holders.set(name, me);
    stacks.set(name, [...(stacks.get(name) ?? []), { me, driver }]);
    drivers.push(driver);
    const legacy = LEGACY[name];
    if (legacy) state[legacy] = "wired";
  }
  return {
    state,
    wired,
    missing,
    unwire() {
      called.forEach((set, i) => {
        const name = names[i]!;
        const rest = (stacks.get(name) ?? []).filter((x) => x.me !== me);
        stacks.set(name, rest);
        if (holders.get(name) !== me) {
          // a later daemon holds the seam: this one's own leftovers (an engine opener the module retired when it was replaced) are closed now
          const mine = drivers[i];
          try {
            void (mine as { retire?: () => Promise<void> } | undefined)?.retire?.();
          } catch {
            /* shutting down */
          }
          return;
        }
        holders.delete(name);
        try {
          set(null);
        } catch {
          /* shutting down: one module's refusal must not keep the others wired */
        }
        // the daemon that wired before this one and is still running gets its seam back
        const before = rest.at(-1);
        if (before) {
          holders.set(name, before.me);
          try {
            set(before.driver);
          } catch {
            /* it keeps whatever it had */
          }
        }
      });
    },
    owns: (setter) => holders.get(setter) === me,
  };
}
