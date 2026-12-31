// A Launcher that puts an account's key into the engine process's environment through the Vault fill (vault-use). The handle is all the driver, the engine and the logs ever hold;
// the value exists in this call, in the child's environment, and in the scrubber that removes it from what the child writes. It is never in an argv, a file, an event or an error message.
import { createScrubber, runWithVault, WITHHELD } from "../../vault-use/index.ts";
import type { Scrubber, Secret, Used, ValueSource, VaultRunDeps, Where } from "../../vault-use/index.ts";
import { LaunchError } from "../cli/launcher.ts";
import { lines } from "../cli/lines.ts";
import type { CliProcess, EdgeKey, LaunchSpec, Launcher } from "../cli/types.ts";
import { CRED_FILES_ENV } from "./credentials.ts";
import { SERVER_SIGNIN_ENV } from "../../../../lib/claude-signin.ts";

/**
 * The tokens inside a sign-in file map: every string long enough to be one, read through the files that are themselves JSON. The file text and the map are not secrets of their own (their braces and quotes
 * would match every line of the engine's JSON output); the tokens in them are.
 */
export function credentialLeaves(json: string): string[] {
  const out = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === "string") {
      try {
        const inner = JSON.parse(v) as unknown;
        if (inner !== null && typeof inner === "object") {
          walk(inner);
          return;
        }
      } catch {
        /* plain text */
      }
      if (v.length >= 12 && !/[{}"\s]/.test(v)) out.add(v);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v !== null && typeof v === "object") Object.values(v as Record<string, unknown>).forEach(walk);
  };
  try {
    walk(JSON.parse(json));
  } catch {
    /* not a file map */
  }
  return [...out];
}

/**
 * The hosts each engine's own key goes to, for an item that names none: the vendor's API, fixed by the engine. An account the Vault made for one of these engines (a sign-in, a pasted key) has no list of
 * its own, and the engine can reach nothing else with it. A secret that is not one of these (a plugin's) has no fallback and is refused until a person sets the item's Allowed hosts.
 */
export const VENDOR_HOSTS: Readonly<Record<string, readonly string[]>> = {
  CLAUDE_CODE_OAUTH_TOKEN: ["api.anthropic.com"],
  ANTHROPIC_API_KEY: ["api.anthropic.com"],
  CODEX_API_KEY: ["api.openai.com"],
  XAI_API_KEY: ["api.x.ai"],
};

/**
 * What an engine's own key may do at its vendor's host, for an item that names nothing narrower. An API key is for the vendor's /v1 API only. A sign-in token is not narrowed: the vendor's program calls
 * its own account endpoints with it, which are not listed here and cannot be tested without the vendor, so a narrower default would break it.
 */
export const VENDOR_PATHS: Readonly<Record<string, readonly string[]>> = {
  ANTHROPIC_API_KEY: ["/v1"],
  CODEX_API_KEY: ["/v1"],
  XAI_API_KEY: ["/v1"],
};

export interface FillWho {
  agentId: string;
  asker: string;
  where: Where;
  traceId: string;
  /** The chat the turn is in: a use held for approval is then a card in that chat, and its answer comes back to the turn. */
  threadId?: string;
}

export interface FillLauncherDeps {
  inner: Launcher;
  source: ValueSource;
  reportMiss: VaultRunDeps["reportMiss"];
  who: FillWho;
  /** The handle of the key this engine runs on. Every other handle in `env` is read as the agent's own use. */
  accountHandle?: string;
  /** Keys a person typed into a plugin's own settings: its programs open them, as a connected app opens its key. */
  appHandles?: readonly string[];
  /** Environment variable name to the Vault handle whose value goes there. */
  env: Readonly<Record<string, string>>;
  /**
   * Keys at the network edge (K4): the process is given a placeholder and the value goes to the sandbox's egress proxy through `spec.edge`, for the hosts the item allows (or, for an item that names none,
   * VENDOR_HOSTS). Sign-in files (VYRE_CRED_FILES) cannot be a placeholder and still travel as before. A key with no hosts is refused with the field to set. Set this only where the launcher honours `spec.edge`.
   */
  keysAtEdge?: boolean;
  /** Items the fill used (ids and handles only): for the audit and the usage record. */
  onUsed?(used: readonly Used[]): void;
  /**
   * Sign-in files the CLI rewrote (a refreshed token), with the item they were filled from, the person the turn ran for and the value the fill gave: the host saves them back if they are still a
   * sign-in of that account and newer than what the item holds (host/src/seams/signin-refresh.ts). Omitted: a refresh is lost when the files are removed.
   */
  saveSignin?(r: {
    itemId: string;
    asker: string;
    filled: string;
    files: Readonly<Record<string, string | null>>;
  }): Promise<unknown>;
}

/** What a refusal from the Vault is called to the engine: the Vault's own permission codes pass through, the rest is the account being unusable. */
export function fillErrorCode(code: string): string {
  if (code === "permission.needs_approval") return "engine.key_held";
  return code === "permission.no_grant" || code === "permission.provider_label" ? code : "engine.account_unavailable";
}

/**
 * The engine's output line by line, each line scrubbed on its own. The protocol is one JSON object per line, so a value never spans two lines; scrubbing per line adds no delay, where
 * the Vault's stream scrubber holds back the tail of a stream until more arrives (right for a command's output, wrong for an engine that stays up between turns).
 */
async function* scrubbedLines(
  source: AsyncIterable<Uint8Array | string>,
  scrubber: Scrubber,
  onMiss: (hit: readonly Secret[]) => void,
): AsyncGenerator<string> {
  for await (const line of lines(source)) {
    const clean = scrubber.scrub(line);
    const hit = scrubber.residual(clean);
    if (hit.length > 0) {
      onMiss(hit);
      yield `${WITHHELD}\n`;
      continue;
    }
    yield `${clean}\n`;
  }
}

export function createFillLauncher(d: FillLauncherDeps): Launcher {
  /** What the Vault said about each handle this launcher asked for: the item and where it may be sent. Never the value. */
  const seen = new Map<
    string,
    {
      itemId: string;
      allowedHosts: readonly string[];
      allowedPaths: readonly string[];
      allowedMethods: readonly string[];
      allowedPlaces: readonly string[];
      signinNo?: string;
    }
  >();
  const source: ValueSource = {
    async lookup(handle, who) {
      // the account's own key is the server starting the engine on it, not the agent asking for a key, and so is the key a person typed for a plugin; any other handle stays the agent's to be given
      const as = handle === d.accountHandle ? { ...who, account: true } : d.appHandles?.includes(handle) ? { ...who, app: true } : who;
      const r = await d.source.lookup(handle, as);
      if (r.kind === "value")
        seen.set(handle, {
          itemId: r.itemId,
          allowedHosts: r.allowedHosts ?? [],
          allowedPaths: r.allowedPaths ?? [],
          allowedMethods: r.allowedMethods ?? [],
          allowedPlaces: r.allowedPlaces ?? [],
          ...(r.signinNo ? { signinNo: r.signinNo } : {}),
        });
      return r;
    },
  };
  return {
    async spawn(spec: LaunchSpec): Promise<CliProcess> {
      // Set from inside the executor; held in an object so the code after the await sees them as they are.
      const got: { proc?: CliProcess; filled: Record<string, string>; failure?: unknown } = { filled: {} };
      // The item the sign-in files came from is known once the fill has answered; a process that ends before that waits for it. Null when the start failed: nothing is saved then.
      const credHandle = d.env[CRED_FILES_ENV];
      let itemIs: (id: string | null) => void = () => undefined;
      const item = new Promise<string | null>((r) => {
        itemIs = r;
      });
      const save = d.saveSignin;
      const signinBack =
        credHandle !== undefined && save
          ? async (files: Readonly<Record<string, string | null>>): Promise<void> => {
              const itemId = await item;
              const filled = got.filled[CRED_FILES_ENV];
              if (itemId !== null && filled !== undefined) await save({ itemId, asker: d.who.asker, filled, files });
            }
          : undefined;
      let run: Awaited<ReturnType<typeof runWithVault>>;
      try {
        run = await runWithVault(
          { source, reportMiss: d.reportMiss },
          {
            tool: "engine_launch",
            args: { env: d.env },
            traceId: d.who.traceId,
            agentId: d.who.agentId,
            asker: d.who.asker,
            where: d.who.where,
          },
          async (args) => {
            got.filled = (args as { env: Record<string, string> }).env;
            // The Vault leaves a handle it does not know as text; a process must not start with that in place of a key.
            if (Object.entries(d.env).some(([name, handle]) => got.filled[name] === handle)) {
              got.failure = new LaunchError("engine.account_unavailable", "The account's key is not in the Vault.");
              throw got.failure;
            }
            // keys at the edge: each value but a sign-in file map leaves the environment and goes to the sandbox's proxy, with the hosts it may be sent to
            const env = { ...got.filled };
            const edge: EdgeKey[] = [];
            if (d.keysAtEdge === true)
              for (const [name, handle] of Object.entries(d.env)) {
                if (name === CRED_FILES_ENV || name === SERVER_SIGNIN_ENV) continue;
                const was = seen.get(handle);
                const own = was?.allowedHosts ?? [];
                const hosts = own.length > 0 ? own : (VENDOR_HOSTS[name] ?? []);
                if (was === undefined || hosts.length === 0) {
                  got.failure = new LaunchError(
                    "engine.account_unavailable",
                    `${handle} has no allowed hosts, so an engine in a sandbox cannot use it. Set the item's Allowed hosts in the Vault (for example api.example.com).`,
                  );
                  throw got.failure;
                }
                // an item that names hosts is as narrow as its owner made it; one that names none gets the vendor's own default
                const paths = was.allowedPaths.length > 0 ? was.allowedPaths : (VENDOR_PATHS[name] ?? []);
                edge.push({
                  env: name,
                  itemId: was.itemId,
                  value: env[name] as string,
                  ref: handle,
                  hosts,
                  ...(paths.length > 0 ? { paths } : {}),
                  ...(was.allowedMethods.length > 0 ? { methods: was.allowedMethods } : {}),
                  ...(was.allowedPlaces.length > 0 ? { places: was.allowedPlaces } : {}),
                });
                delete env[name];
              }
            let p: CliProcess;
            try {
              p = await d.inner.spawn({
                ...spec,
                env: { ...spec.env, ...env },
                ...(edge.length > 0 ? { edge } : {}),
                ...(signinBack ? { signinBack } : {}),
                ...(credHandle !== undefined && seen.get(credHandle)?.signinNo
                  ? { signinNo: seen.get(credHandle)!.signinNo! }
                  : {}),
              });
            } catch (e) {
              got.failure = e;
              throw e;
            }
            got.proc = p;
            // Nothing the vault scrubber would see: the engine's output is scrubbed below, line by line.
            return "";
          },
        );
      } catch (e) {
        itemIs(null);
        throw e;
      }
      // A start that failed for its own reasons (the program is not installed) keeps its own code.
      if (got.failure instanceof LaunchError) {
        itemIs(null);
        throw got.failure;
      }
      if (!run.ok) {
        itemIs(null);
        throw new LaunchError(fillErrorCode(run.error.code), run.error.message);
      }
      const started = got.proc;
      const named = Object.values(d.env);
      if (started === undefined || run.used.length !== new Set(named).size) {
        // A handle the Vault did not know was left as text; the process must not run with that in its place.
        itemIs(null);
        started?.kill("SIGKILL");
        throw new LaunchError("engine.account_unavailable", "The account's key is not in the Vault.");
      }
      itemIs(credHandle !== undefined ? (run.used.find((u) => u.handle === credHandle)?.itemId ?? null) : null);
      d.onUsed?.(run.used);
      const secrets: Secret[] = Object.entries(d.env).flatMap(([name, handle]) => {
        const itemId = run.used.find((u) => u.handle === handle)?.itemId ?? handle;
        const value = got.filled[name] ?? "";
        // the mark of a server sign-in is no secret: blanking it would blank every such character the engine prints
        if (name === SERVER_SIGNIN_ENV) return [];
        return name === CRED_FILES_ENV
          ? credentialLeaves(value).map((leaf) => ({ handle, itemId, value: leaf }))
          : [{ handle, itemId, value }];
      });
      const scrubber = createScrubber(secrets);
      return {
        pid: started.pid,
        stdout: scrubbedLines(started.stdout, scrubber, (hit) => {
          for (const h of hit)
            void Promise.resolve(d.reportMiss({ itemId: h.itemId, place: "terminal", traceId: d.who.traceId })).catch(
              () => undefined,
            );
        }),
        write: (data) => started.write(data),
        endInput: () => started.endInput(),
        exited: started.exited,
        // The last bytes of stderr can start in the middle of a value; a fragment that survives the scrub withholds the whole tail.
        stderrTail: () => {
          const text = scrubber.scrub(started.stderrTail());
          return scrubber.residual(text).length > 0 ? WITHHELD : text;
        },
        kill: (signal) => started.kill(signal),
      };
    },
  };
}
