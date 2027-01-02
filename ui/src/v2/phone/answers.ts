// Who answers the first message in a project chat that has no lead of its own. The server decides (modules/chat/handlers/no-lead.ts); this says the same beforehand, and nothing when it is not sure.
import type { SurfaceData } from '../surface.ts';
import { leadOfProject } from '../room/project-data.ts';
import type { Thread } from './types.ts';

/** The project's lead comes into a chat that is older than it; with no lead the person's own agent answers, unless another agent is already there. A read that fails claims nothing. */
export async function whoAnswers(data: SurfaceData, projectId: string, here: readonly string[]): Promise<Pick<Thread, 'comes' | 'mine'>> {
  try {
    const record = (await data.get('phone.record', { projectId })) as { channelId?: string } | null;
    if (!record?.channelId) return {};
    const channel = await data.get('phone.channel', { channelId: record.channelId });
    if (!channel) return {};
    const lead = leadOfProject(channel, null, null);
    if (lead) return { comes: lead };
    const own = (await data.get('phone.assistant', {})) as { agentId: string; name: string } | null;
    return here.some((k) => k.startsWith('agt_') && k !== own?.agentId) ? {} : { mine: own };
  } catch {
    return {}; // standard-ok: the page then only says there are no messages yet
  }
}
