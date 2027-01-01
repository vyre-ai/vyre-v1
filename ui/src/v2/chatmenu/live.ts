// The chat menu's reads and actions, mapped to what the product answers (threads.*, channels.*). A surface merges these into its own maps.
import { readFilesOpen, type FilesOpen } from '../files-open.ts';
import type { LiveClient, LiveMap, LiveMaps } from '../provider/types.ts';

const rec = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' ? (x as Record<string, unknown>) : {});
const does = (cap: string): LiveMap => ({ cap, out: () => ({ ok: true }) });

/** Who can open the project's files. A personal space and a guest are told nothing, and neither is someone whose kind could not be read. */
async function filesOf(client: LiveClient, recordId: string, folderId: string): Promise<FilesOpen | undefined> {
  if (!recordId || !folderId) return undefined;
  const me = await client.call('spaces.switcher', {}).then(rec, () => null);
  if (!me || me['kind'] === 'personal' || String(me['role']).toLowerCase() === 'guest') return undefined;
  return readFilesOpen((c, i) => client.call(c, i), recordId, folderId);
}

/** Whether this person muted this chat or channel. Not known reads as not muted. */
async function mutedNow(t: Record<string, unknown>, client: LiveClient): Promise<boolean> {
  const channel = t['kind'] === 'channel' && t['channelId'];
  const list = await client.call('notifications.mute.list', {}).then((r) => rec(r)['mutes'] as { target: { kind: string; id: string } }[] | undefined, () => undefined);
  return list?.some((m) => m.target.kind === (channel ? 'channel' : 'thread') && m.target.id === String(channel || t['threadId'])) ?? false;
}

/** Whether this chat hides passwords from the AI, only where this person may change that. Not known offers nothing. */
async function hidingNow(t: Record<string, unknown>, client: LiveClient): Promise<{ hiding?: 'on' | 'off' }> {
  const got = await client.call('threads.hiding', { threadId: t['threadId'] }).then(rec, () => null);
  return got?.['mayTurn'] === true ? { hiding: got['hides'] === true ? 'on' : 'off' } : {};
}

/** The project this chat belongs to, with who is in it and whether this person may add to it. A side chat kept to named people is not the project's to add to. */
async function projectOf(t: Record<string, unknown>, client: LiveClient): Promise<{ id: string; members: string[]; mayAdd: boolean; name?: string; recordId?: string; open?: true; lead?: string; files?: FilesOpen } | undefined> {
  let id = t['reach'] === 'project' ? String(t['projectId'] ?? '') : '';
  // someone who may not ask (a guest) is offered what any channel offers; the server still decides what happens
  if (!id && t['kind'] === 'channel') id = await client.call('projects.for_channel', { channelId: String(t['channelId']) }).then((r) => String(rec(r)['projectId'] ?? ''), () => '');
  if (!id) return undefined;
  const reach = rec(await client.call('access.reach', { items: [{ type: 'project', id }] }))['items'] as { level?: string }[] | undefined;
  const manage = reach?.[0]?.level === 'manage';
  // its name and folder live on its record: unread, there is no line to rename it or about its files, and the rest of the menu still works
  const own = await client.call('projects.get', { projectId: id }).then((r) => rec(rec(r)['project']), () => rec(null));
  const files = await filesOf(client, String(own['recordId'] ?? ''), String(own['folderId'] ?? ''));
  const open_ = files ? { files } : {};
  if (!manage) return { id, members: [], mayAdd: false, ...open_ };
  const list = rec(await client.call('projects.members.list', { projectId: id }))['members'] as { principal: string; role?: string }[];
  const named = own['recordId'] ? { name: String(own['title'] ?? ''), recordId: String(own['recordId']) } : {};
  // whether the whole company can open it decides what is said after somebody is taken out; unread, nothing extra is said
  const open = named.recordId ? await client.call('access.shares_of', { resource: { type: 'record', id: named.recordId } }).then((r) => rec(r)['audience'] === 'space', () => false) : false;
  const lead = list.find((x) => x.role === 'lead')?.principal;
  return { id, members: list.map((x) => x.principal), mayAdd: true, ...named, ...(open ? { open: true as const } : {}), ...(lead ? { lead } : {}), ...open_ };
}

export const chatMenuMaps: LiveMaps = {
  get: {
    'chatmenu.chat': {
      cap: 'threads.get',
      input: (i) => ({ threadId: rec(i)['threadId'] }),
      // a channel is asked whether this person may manage it; a channel that does not say so is one they may not
      out: async (raw, _input, _also, _call, client) => {
        const thread = rec(raw)['thread'];
        const t = rec(thread);
        if (!client || !thread) return thread ?? null;
        const [project, muted, hiding] = await Promise.all([projectOf(t, client), mutedNow(t, client), hidingNow(t, client)]);
        if (t['kind'] !== 'channel' || !t['channelId']) return { ...t, muted, ...hiding, ...(project ? { project } : {}) };
        const channel = rec(rec(await client.call('channels.get', { channelId: t['channelId'] }))['channel']);
        return { ...t, muted, ...hiding, mayManage: channel['mayManage'] === true, ...(project ? { project } : {}) };
      },
    },
  },
  act: {
    'chatmenu.mute': does('notifications.mute.set'),
    'chatmenu.unmute': does('notifications.mute.clear'),
    'chatmenu.hiding': does('threads.hiding_set'),
    'chatmenu.pick': does('threads.set_pick_who'),
    'chatmenu.rename': does('threads.update'),
    'chatmenu.renameChannel': does('channels.update'),
    'chatmenu.add': does('threads.members.add'),
    'chatmenu.addChannel': does('channels.members.add'),
    'chatmenu.addProject': { ...does('projects.members.set'), input: (i) => ({ ...rec(i), idempotencyKey: crypto.randomUUID() }) },
    'chatmenu.remove': does('threads.members.remove'),
    'chatmenu.removeProject': { cap: 'projects.members.remove', out: (raw) => ({ ok: true, stillIn: rec(raw)['stillIn'] ?? [] }) },
    'chatmenu.removeChannel': does('channels.members.remove'),
    'chatmenu.renameProject': does('records.update'),
    'chatmenu.limitProject': does('access.audience_set'),
    'chatmenu.archiveProject': does('projects.archive'),
    'chatmenu.unarchiveProject': does('projects.unarchive'),
    'chatmenu.archive': does('threads.archive'),
    'chatmenu.unarchive': does('threads.unarchive'),
    'chatmenu.delete': does('threads.delete'),
    'chatmenu.restore': does('threads.restore'),
    'chatmenu.leave': does('threads.leave'),
    'chatmenu.join': does('channels.join'),
    'chatmenu.leaveChannel': does('channels.leave'),
    'chatmenu.archiveChannel': does('channels.archive'),
    'chatmenu.unarchiveChannel': does('channels.unarchive'),
  },
};
