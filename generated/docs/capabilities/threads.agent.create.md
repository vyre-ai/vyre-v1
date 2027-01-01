# threads.agent.create

Make a listening agent that belongs to this chat or channel: a name, a one-line brief and a model. Not on the Agents page; removed with the chat or when taken out of it

| | |
|---|---|
| Module | chat |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | agents.create |
| Grant level | use |
| Risk | medium |
| Resource | thread (/threadId) |
| Gate | authority (agents) when gate.by_actor(input) |
| Idempotency | key |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/threads/agent/create |
| MCP tool | threads_agent_create (chats) |
| CLI | none |
| Emits | agent.engaged, thread.updated |

## Input

```ts
type In = {
  threadId: string;
  name: string;
  brief?: string;
  model?: string;
  mode?: "lead" | "listen" | "quiet";
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  thread: {
    threadId: string;
    kind: "chat" | "channel" | "thread" | "ask" | "run" | "helper" | "console";
    title?: string;
    renamedFrom?: string;
    starter?: string;
    channelId?: string;
    parentThreadId?: string;
    parentMessageId?: string;
    recordId?: string;
    folderId?: string;
    scopeType?: string;
    scopeId?: string;
    listed: boolean;
    planMode: boolean;
    mode?: "ask" | "auto" | "plan" | "never";
    agentRepliesInThreads?: boolean;
    pickWhoAnswers?: boolean;
    members: Array<{
        kind: "person" | "agent" | "actor" | "service";
        id: string;
      }>;
    agents: Array<{
        agentId: string;
        mode: "lead" | "listen";
        model?: string;
        provider?: string;
        effort?: "low" | "medium" | "high" | "max";
        accountRef?: string;
        accountPickedBy?: string;
        watches?: boolean;
        when?: "always" | "topics" | "hours";
        topics?: string;
        hoursFrom?: string;
        hoursTo?: string;
        style?: "short" | "full";
        quiet?: boolean;
        plain?: boolean;
        owned?: boolean;
        fromSeq?: number;
      }>;
    createdAt: number;
    closedAt?: number;
    hidingOff?: boolean;
    projectId?: string;
    reach?: "project" | "people";
    closedBy?: string;
    closedHow?: "person" | "work_done";
    result?: string;
    foldedInto?: string;
    archived?: boolean;
    line?: string;
    lineKind?: "done" | "asked" | "stopped" | "running" | "waiting" | "quiet";
    lineAt?: number;
    working?: boolean;
    pieceId?: string;
    joinedAt?: Record<string, unknown>;
    sharedAt?: number;
    replyCount?: number;
    lastMessageAt?: number;
    path?: Array<{
        title: string;
        threadId: string;
      }>;
    unread?: number;
    following?: boolean;
    muted?: boolean;
    repliers?: Array<{
        kind: "person" | "agent" | "actor" | "service";
        id: string;
      }>;
    parentTitle?: string;
    preview?: string;
  };
  agentId: string;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input
- validation.duplicate
- validation.not_found
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "brief": "example",
    "idempotencyKey": "idem_1",
    "mode": "lead",
    "model": "example",
    "name": "Checker",
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "agentId": "agt_a1b2c3",
    "thread": {
      "agentRepliesInThreads": true,
      "agents": [
        {
          "accountPickedBy": "example",
          "accountRef": "example",
          "agentId": "agt_a1b2c3",
          "effort": "low",
          "fromSeq": 1,
          "hoursFrom": "09:00",
          "hoursTo": "09:00",
          "mode": "lead",
          "model": "claude-sonnet-5-5",
          "owned": true,
          "plain": true,
          "provider": "anthropic",
          "quiet": true,
          "style": "short",
          "topics": "example",
          "watches": true,
          "when": "always"
        }
      ],
      "archived": true,
      "channelId": "chn_a1b2c3",
      "closedAt": 1760000000000,
      "closedBy": "example",
      "closedHow": "person",
      "createdAt": 1760000000000,
      "foldedInto": "thr_a1b2c3",
      "folderId": "fld_a1b2c3",
      "following": true,
      "hidingOff": true,
      "joinedAt": {},
      "kind": "chat",
      "lastMessageAt": 1760000000000,
      "line": "example",
      "lineAt": 1760000000000,
      "lineKind": "done",
      "listed": true,
      "members": [
        {
          "id": "usr_a1b2c3",
          "kind": "person"
        }
      ],
      "mode": "ask",
      "muted": true,
      "parentMessageId": "msg_a1b2c3",
      "parentThreadId": "thr_a1b2c3",
      "parentTitle": "example",
      "path": [
        {
          "threadId": "thr_a1b2c3",
          "title": "example"
        }
      ],
      "pickWhoAnswers": true,
      "pieceId": "tsk_a1b2c3",
      "planMode": true,
      "preview": "example",
      "projectId": "prj_a1b2c3",
      "reach": "project",
      "recordId": "rec_a1b2c3",
      "renamedFrom": "example",
      "repliers": [
        {
          "id": "usr_a1b2c3",
          "kind": "person"
        }
      ],
      "replyCount": 1,
      "result": "example",
      "scopeId": "example",
      "scopeType": "record",
      "sharedAt": 1760000000000,
      "starter": "example",
      "threadId": "thr_a1b2c3",
      "title": "example",
      "unread": 1,
      "working": true
    }
  }
}
```
