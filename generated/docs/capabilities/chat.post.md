# chat.post

Post a message in a thread or channel; routes to the lead agent or @mentioned agents and records mentions

| | |
|---|---|
| Module | chat |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | use |
| Risk | medium |
| Resource | thread (/threadId) |
| Gate | none |
| Idempotency | key |
| Offline | queue |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/chat/post |
| MCP tool | chat_post (chats) |
| CLI | vyre chat post |
| Emits | message.received, message.mentioned, message.direct, thread.replied, thread.unarchived, thread.reopened, agent.engaged |

## Input

```ts
type In = {
  threadId: string;
  body: string;
  blocks?: Array<{
      type: string;
      v: number;
      data: unknown;
    }>;
  attachments?: Array<string>;
  replyTo?: string;
  mentions?: Array<{
      kind: "person" | "agent";
      id: string;
    }>;
  via?: {
    routineOwner: string;
  };
  clientId?: string;
  screen?: {
    place: string;
    title?: string;
    open?: Array<{
        type: string;
        id: string;
        title?: string;
      }>;
    selection?: Array<{
        type: string;
        id: string;
        title?: string;
      }>;
    filters?: Record<string, unknown>;
    rows?: {
      shown: number;
      total?: number;
      sample?: Array<string>;
    };
    actions?: Array<string>;
    focus?: string;
  };
  alsoToChat?: boolean;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  message: {
    messageId: string;
    threadId: string;
    threadSeq: number;
    author: {
      kind: "person" | "agent" | "actor" | "service";
      id: string;
    };
    kind: "text" | "agent" | "system" | "quiet";
    body: string;
    blocks: Array<{
        type: string;
        v: number;
        id: string;
        data: unknown;
        state?: "live" | "done" | "waiting" | "error";
        traceId: string;
      }>;
    steps?: Array<{
        id: string;
        at?: number;
        ms?: number;
        say: string;
        state: "running" | "done" | "failed" | "waiting" | "stopped";
        kind: "tool" | "words" | "you";
        more?: string;
        by?: {
          name: string;
        };
      }>;
    replyTo?: string;
    via?: {
      routineOwner: string;
    };
    paidBy?: string;
    filledBy?: string;
    terminal?: boolean;
    depth: number;
    attachments: Array<string>;
    reactions: Array<{
        emoji: string;
        by: Array<string>;
      }>;
    pinned: boolean;
    editedAt?: number;
    createdAt: number;
    enc?: number;
    passwordHidden?: boolean;
    modelSaw?: string;
    mentions?: Array<{
        kind: "person" | "agent";
        id: string;
      }>;
  };
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.limit
- permission.no_grant
- permission.plan_mode
- validation.bad_input
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "alsoToChat": true,
    "attachments": [
      "fil_a1b2c3"
    ],
    "blocks": [
      {
        "data": {},
        "type": "example",
        "v": 1
      }
    ],
    "body": "example",
    "clientId": "msg_a1b2c3",
    "idempotencyKey": "idem_1",
    "mentions": [
      {
        "id": "usr_a1b2c3",
        "kind": "person"
      }
    ],
    "replyTo": "msg_a1b2c3",
    "screen": {
      "actions": [
        "example"
      ],
      "filters": {},
      "focus": "example",
      "open": [
        {
          "id": "rec_a1b2c3",
          "title": "example",
          "type": "record"
        }
      ],
      "place": "records",
      "rows": {
        "sample": [
          "example"
        ],
        "shown": 1,
        "total": 1
      },
      "selection": [
        {
          "id": "rec_a1b2c3",
          "title": "example",
          "type": "record"
        }
      ],
      "title": "example"
    },
    "threadId": "thr_a1b2c3",
    "via": {
      "routineOwner": "usr_a1b2c3"
    }
  },
  "output": {
    "message": {
      "attachments": [
        "fil_a1b2c3"
      ],
      "author": {
        "id": "usr_a1b2c3",
        "kind": "person"
      },
      "blocks": [
        {
          "data": {},
          "id": "blk_a1b2c3",
          "state": "live",
          "traceId": "0123456789abcdef0123456789abcdef",
          "type": "record_card",
          "v": 1
        }
      ],
      "body": "example",
      "createdAt": 1760000000000,
      "depth": 1,
      "editedAt": 1760000000000,
      "enc": 1,
      "filledBy": "agt_a1b2c3",
      "kind": "text",
      "mentions": [
        {
          "id": "usr_a1b2c3",
          "kind": "person"
        }
      ],
      "messageId": "msg_a1b2c3",
      "modelSaw": "example",
      "paidBy": "usr_a1b2c3",
      "passwordHidden": true,
      "pinned": true,
      "reactions": [
        {
          "by": [
            "example"
          ],
          "emoji": "thumbs_up"
        }
      ],
      "replyTo": "msg_a1b2c3",
      "steps": [
        {
          "at": 1760000000000,
          "by": {
            "name": "example"
          },
          "id": "example",
          "kind": "tool",
          "more": "example",
          "ms": 1,
          "say": "Read a page",
          "state": "running"
        }
      ],
      "terminal": true,
      "threadId": "thr_a1b2c3",
      "threadSeq": 1,
      "via": {
        "routineOwner": "usr_a1b2c3"
      }
    }
  }
}
```
