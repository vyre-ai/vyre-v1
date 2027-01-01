# threads.agent.configure

Pick the model, provider, effort or account an agent answers with, for this chat or as the agent default; null clears a field

| | |
|---|---|
| Module | chat |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | use |
| Risk | medium |
| Resource | thread (/threadId) |
| Gate | authority (money) when engine.account_changes(input) |
| Idempotency | natural |
| Offline | queue |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/threads/agent/configure |
| MCP tool | threads_agent_configure (chats) |
| CLI | none |
| Emits | thread.updated |

## Input

```ts
type In = {
  threadId: string;
  agentId: string;
  model?: string | null;
  provider?: string | null;
  effort?: ("low" | "medium" | "high" | "max") | null;
  accountRef?: string | null;
  scope?: "chat" | "agent";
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
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "accountRef": "example",
    "agentId": "agt_a1b2c3",
    "effort": "low",
    "model": "example",
    "provider": "example",
    "scope": "chat",
    "threadId": "thr_a1b2c3"
  },
  "output": {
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
