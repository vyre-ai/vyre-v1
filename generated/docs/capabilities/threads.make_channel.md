# threads.make_channel

Make a private chat into a channel with another person; the chat itself stays private

| | |
|---|---|
| Module | chat |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | channels.create |
| Grant level | edit |
| Risk | medium |
| Resource | thread (create under /threadId) |
| Gate | authority (access) when gate.by_actor(input) |
| Idempotency | key |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/threads/make_channel |
| MCP tool | threads_make_channel (chats) |
| CLI | none |
| Emits | channel.created, thread.started, thread.promoted, message.received, channel.agent_added, channel.member_added |

## Input

```ts
type In = {
  threadId: string;
  personId: string;
  name?: string;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  channel: {
    channelId: string;
    mainThreadId: string;
    name: string;
    topic?: string;
    visibility: "public" | "invite";
    folderId?: string;
    recordId?: string;
    archived: boolean;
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
    unread: number;
    createdAt: number;
    mayManage?: boolean;
    restricted?: boolean;
  };
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input

## Example

```json
{
  "name": "example",
  "input": {
    "idempotencyKey": "idem_1",
    "name": "example",
    "personId": "usr_a1b2c3",
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "channel": {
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
      "createdAt": 1760000000000,
      "folderId": "fld_a1b2c3",
      "mainThreadId": "thr_a1b2c3",
      "mayManage": true,
      "members": [
        {
          "id": "usr_a1b2c3",
          "kind": "person"
        }
      ],
      "name": "intake",
      "recordId": "rec_a1b2c3",
      "restricted": true,
      "topic": "example",
      "unread": 1,
      "visibility": "public"
    }
  }
}
```
