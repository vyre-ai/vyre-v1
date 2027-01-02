// What a press in the Websites window writes. Each write that waits for a yes says so and changes nothing on the screen.
import type { SurfaceCtx } from "../surface.ts";
import { databaseActs } from "./database.ts";
import { pauseOn } from "../upload-early.ts";
import { isZip, pickedFolder, pickedZip, upload } from "./from-computer.ts";
import type { Picked, Source } from "./from-computer.ts";
import { envWith, heldTask, refusal, repoName, WAITING } from "./model.ts";
import type { Note } from "./model.ts";
import type { DomainState, EnvList, Site } from "./queries.ts";
import type { SiteView } from "./site-views.ts";

export type Page = Omit<SiteView, "now"> & { picked?: Picked | null };

export type Room = {
  page: Page;
  ctx(): SurfaceCtx;
  draw(): void;
  /** One write at a time; `here` says whether the person is still on the screen it was pressed on. */
  write(work: (here: () => boolean) => Promise<void>): void;
  say(text: string, bad?: boolean): void;
  open(siteId: string): void;
  reread(): Promise<void>;
  readDomains(): Promise<void>;
  readEnv(): Promise<void>;
  readBackups(): Promise<void>;
  el: HTMLElement;
};

export function siteActs(room: Room): Record<string, (id: string, sure: string) => void> {
  const { page } = room;
  let made = 0;
  let createKey = "";
  let createSaid = "";
  const key = (): string => `site-${room.ctx().now()}-${++made}`;

  /** The answer, or null when the write waits for a yes or the person has left. */
  const send = async (here: () => boolean, name: string, input: unknown, what: string): Promise<{ out: unknown } | null> => {
    const out = await room.ctx().data.act(name, input);
    if (!here()) return null;
    const task = heldTask(out);
    if (!task) return { out };
    page.notes = [{ text: `${what} ${WAITING}`, task }];
    return null;
  };

  const onSite = (name: string, more: object, what: string, done: string): void => {
    const siteId = page.site?.siteId;
    if (!siteId) return;
    room.write(async (here) => {
      if (!(await send(here, name, { siteId, ...more }, what))) return;
      page.notes = [{ text: done }];
      await room.reread();
    });
  };

  /** A press that takes something away is made twice. */
  const twice = (mark: string, sure: string, go: () => void): void => {
    if (page.busy) return;
    if (sure === mark) return go();
    page.sure = mark;
    room.draw();
  };

  /** Makes the website and starts publishing it. */
  const make = async (here: () => boolean, input: { name: string; source: Source | { repo: string; branch?: string; tokenHandle?: string } }): Promise<void> => {
    // the same words sent again carry the same key, so a second try never makes a second website
    const words = JSON.stringify(input);
    if (words !== createSaid) {
      createSaid = words;
      createKey = key();
    }
    const got = await send(here, "sites.create", { ...input, idempotencyKey: createKey }, "Making the website");
    if (!got) return;
    createSaid = "";
    const { siteId } = (got.out as { site: Site }).site;
    let said: Note[];
    try {
      const task = heldTask(await room.ctx().data.act("sites.deploy", { siteId }));
      said = task ? [{ text: `The website is made. Publishing it ${WAITING}`, task }] : [{ text: "The website is made. Publishing has started." }];
    } catch (e) {
      said = [{ text: "The website is made, but publishing did not start.", bad: true }, refusal(e)];
    }
    if (!here()) return;
    room.open(siteId);
    page.notes = said;
    room.draw();
  };

  /** What went up is kept while the person stays here, so trying again after a refusal does not upload it twice. */
  let sent: { picked: Picked; source: Source } | null = null;

  const create = (): void => {
    if (page.busy) return;
    const t = page.typed;
    const name = (t["name"] ?? "").trim();
    const repo = repoName(t["repo"] ?? "");
    const picked = page.picked;
    if (!name) return room.say("Give the website a name.", true);
    if (picked) {
      return room.write(async (here) => {
        if (sent?.picked !== picked) {
          const source = await upload(
            room.ctx().data,
            room.ctx().putBlob,
            picked,
            room.ctx().now(),
            (done, of) => {
              if (!here()) return;
              page.notes = [{ text: `Uploading ${done + 1} of ${of} files.` }];
              room.draw();
            },
            pauseOn(room.ctx()),
          );
          sent = { picked, source };
        }
        if (here()) await make(here, { name, source: sent.source });
      });
    }
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return room.say("Put in the GitHub project, like company/website, or choose a folder.", true);
    const branch = (t["branch"] ?? "").trim();
    room.write((here) => make(here, { name, source: { repo, ...(branch ? { branch } : {}), ...(t["token"] ? { tokenHandle: t["token"] } : {}) } }));
  };

  /** The browser's own chooser, opened inside the person's press. */
  const choose = (zip: boolean): void => {
    const pick = room.ctx().pickFile;
    if (page.busy || !pick) return;
    void pick(zip ? { accept: ".zip,.tar.gz,.tgz" } : { folder: true }).then(
      (files) => {
        if (!files?.length) return;
        if (zip && !isZip(files[0]!)) return room.say("Choose a .zip, .tar.gz or .tgz file.", true);
        const picked = zip ? pickedZip(files[0]!) : pickedFolder(files);
        if (!picked.files.length) return room.say("There is nothing in that folder to publish.", true);
        page.picked = picked;
        if (!(page.typed["name"] ?? "").trim()) page.typed["name"] = picked.name;
        page.notes = [];
        room.draw();
      },
      () => undefined, // standard-ok: a second press while the chooser is open
    );
  };

  const changeEnv = (change: Parameters<typeof envWith>[1], what: string, done: string, clear: boolean): void => {
    const siteId = page.site?.siteId;
    if (!siteId) return;
    room.write(async (here) => {
      // read again first: the whole list is written, and someone else may have added to it
      const fresh = (await room.ctx().data.get("sites.env", { siteId })) as EnvList;
      if (!here()) return;
      if (!(await send(here, "sites.env_set", { siteId, entries: envWith(fresh.entries, change) }, what))) return;
      if (clear) for (const k of ["envName", "envValue", "envKey"]) delete page.typed[k];
      page.notes = [{ text: done }];
      await room.readEnv();
    });
  };

  const addEnv = (): void => {
    const name = (page.typed["envName"] ?? "").trim();
    const vaultHandle = page.typed["envKey"] ?? "";
    const value = page.typed["envValue"] ?? "";
    if (!/^[A-Za-z_]\w*$/.test(name)) return room.say("A name has letters, numbers and _ only, and does not start with a number.", true);
    if (!vaultHandle && !value) return room.say("Type a value, or choose a secret from the Vault.", true);
    changeEnv({ add: { name, ...(vaultHandle ? { vaultHandle } : { value }) } }, "Saving the setting", "Saved. It counts from the next time you publish.", true);
  };

  const addDomain = (): void => {
    const siteId = page.site?.siteId;
    const domain = (page.typed["domain"] ?? "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "").toLowerCase();
    if (!siteId) return;
    if (!domain.includes(".")) return room.say("Put in the domain, like www.yourcompany.com.", true);
    room.write(async (here) => {
      const got = await send(here, "sites.domain_add", { siteId, domain, idempotencyKey: key() }, "Adding the domain");
      if (!got) return;
      page.records = got.out as DomainState;
      delete page.typed["domain"];
      await room.readDomains();
    });
  };

  const check = (domain: string): void => {
    const siteId = page.site?.siteId;
    if (!siteId) return;
    room.write(async (here) => {
      const got = (await room.ctx().data.get("sites.domain_check", { siteId, domain })) as DomainState;
      if (!here()) return;
      page.records = got;
      await room.readDomains();
    });
  };

  const password = (): void => {
    const siteId = page.site?.siteId;
    const word = page.typed["password"] ?? "";
    if (!siteId) return;
    if (word.length < 8) return room.say("A password needs 8 characters or more.", true);
    room.write(async (here) => {
      if (!(await send(here, "sites.password_set", { siteId, password: word }, "Saving the password"))) return;
      delete page.typed["password"];
      page.notes = [{ text: "The password is saved." }];
      await room.reread();
    });
  };

  return {
    ...databaseActs({ el: room.el, page, ctx: room.ctx, draw: room.draw, write: room.write, send, twice, reread: room.reread, readBackups: room.readBackups, key }),
    create,
    choosefolder: () => choose(false),
    choosezip: () => choose(true),
    unpick: () => {
      page.picked = null;
      page.notes = [];
      room.draw();
    },
    deploy: () => onSite("sites.deploy", {}, "Publishing", "Publishing has started."),
    online: () => onSite(page.site?.access === "public" ? "sites.promote" : "sites.publish", {}, "Putting the website online", "The website is online."),
    offline: (_, sure) => twice("offline", sure, () => onSite("sites.stop", {}, "Taking the website offline", "The website is offline.")),
    cancel: (id) => onSite("sites.cancel", { deploymentId: id }, "Cancelling", "Cancelled."),
    rollback: (id, sure) => twice(`rollback:${id}`, sure, () => onSite("sites.rollback", { toDeploymentId: id, idempotencyKey: key() }, "Going back", "The earlier version is in use.")),
    adddomain: addDomain,
    check,
    addenv: addEnv,
    dropenv: (name, sure) => twice(`dropenv:${name}`, sure, () => changeEnv({ drop: name }, "Removing the setting", "Removed. It counts from the next time you publish.", false)),
    password,
    lock: () => onSite("sites.update", { access: "password" }, "Changing who can open it", "Visitors are now asked for the password."),
    unlock: () => onSite("sites.update", { access: "space" }, "Changing who can open it", "Only people in this Space can open it now."),
  };
}
