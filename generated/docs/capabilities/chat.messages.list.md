# chat.messages.list

Messages of a thread by sequence window (last 50 first, older stream in)

| | |
|---|---|
| Module | chat |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | view |
| Risk | low |
| Resource | thread (/threadId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/chat/messages/list |
| MCP tool | chat_messages_list (chats) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  threadId: string;
  before?: number;
  after?: number;
  limit?: number;
};
```

## Output

```ts
type Out = {
  messages: Array<{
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
    }>;
  hasMore: boolean;
  foldedInto?: string;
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
    "after": 1,
    "before": 1,
    "limit": 1,
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "foldedInto": "thr_a1b2c3",
    "hasMore": true,
    "messages": [
      {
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
    ]
  }
}
```
