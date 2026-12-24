# gate.left.list

What your agents left undone because nobody was asked: refused steps, and questions and commands kept for later

| | |
|---|---|
| Module | gate |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | view |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/gate/left/list |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  cursor?: string;
  limit?: number;
};
```

## Output

```ts
type Out = {
  lines: Array<{
      id: string;
      agentId: string;
      threadId: string;
      what: "refused" | "answer" | "command";
      words?: string;
      why?: string;
      messageId?: string;
      times: number;
      at: number;
      fromOutside: boolean;
    }>;
  next?: string;
  total?: number;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input

## Example

```json
{
  "name": "example",
  "input": {
    "cursor": "example",
    "limit": 1
  },
  "output": {
    "lines": [
      {
        "agentId": "agt_a1b2c3",
        "at": 1760000000000,
        "fromOutside": true,
        "id": "lft_a1b2c3",
        "messageId": "msg_a1b2c3",
        "threadId": "thr_a1b2c3",
        "times": 1,
        "what": "refused",
        "why": "example",
        "words": "example"
      }
    ],
    "next": "example",
    "total": 1
  }
}
```
