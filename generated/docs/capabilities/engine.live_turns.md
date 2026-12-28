# engine.live_turns

The turns being written in a thread now, with the text so far: what a chat opened mid-turn shows before it follows the live stream

| | |
|---|---|
| Module | engine |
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
| HTTP | POST /v1/engine/live_turns |
| MCP tool | engine_live_turns (chats) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  threadId: string;
  replies?: boolean;
};
```

## Output

```ts
type Out = {
  turns: Array<{
      turnId: string;
      agentId: string;
      threadId?: string;
      text: string;
      step?: string;
      model?: string;
      elapsed?: number;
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
          name: string;
          cmd?: true;
        }>;
      thoughts?: Array<{
          at: number;
          text: string;
        }>;
    }>;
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
    "replies": true,
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "turns": [
      {
        "agentId": "agt_a1b2c3",
        "elapsed": 1,
        "model": "example",
        "step": "example",
        "steps": [
          {
            "at": 1760000000000,
            "by": {
              "name": "example"
            },
            "cmd": true,
            "id": "example",
            "kind": "tool",
            "more": "example",
            "ms": 1,
            "name": "example",
            "say": "Read a page",
            "state": "running"
          }
        ],
        "text": "example",
        "thoughts": [
          {
            "at": 1760000000000,
            "text": "example"
          }
        ],
        "threadId": "thr_a1b2c3",
        "turnId": "example"
      }
    ]
  }
}
```
