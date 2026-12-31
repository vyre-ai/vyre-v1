# chat.to_assistant

Say something to my own Assistant in our main chat, in one go: finds the Assistant and the chat, and posts the message there

| | |
|---|---|
| Module | chat |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | chats.private |
| Grant level | edit |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | key |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/chat/to_assistant |
| MCP tool | none |
| CLI | none |
| Emits | thread.started, agent.engaged, thread.updated |

## Input

```ts
type In = {
  body: string;
  attachments?: Array<string>;
  mentions?: Array<{
      kind: "person" | "agent";
      id: string;
    }>;
  answering?: string;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  sent: boolean;
  reason?: "no_assistant" | "no_account";
  agentId?: string;
  name?: string;
  threadId?: string;
  message?: {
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
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input
- validation.not_found
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "answering": "msg_a1b2c3",
    "attachments": [
      "fil_a1b2c3"
    ],
    "body": "example",
    "idempotencyKey": "idem_1",
    "mentions": [
      {
        "id": "usr_a1b2c3",
        "kind": "person"
      }
    ]
  },
  "output": {
    "agentId": "agt_a1b2c3",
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
    },
    "name": "example",
    "reason": "no_assistant",
    "sent": true,
    "threadId": "thr_a1b2c3"
  }
}
```
