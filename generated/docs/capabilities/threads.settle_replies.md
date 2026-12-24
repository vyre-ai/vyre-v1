# threads.settle_replies

System: walk every reply chain, a batch at a time, and fold or promote each by the rule (3 messages or fewer and nothing open folds; anything else is promoted; a chain whose facts cannot be read waits). Run it with dryRun first and read the numbers

| | |
|---|---|
| Module | chat |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | edit |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | key |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/threads/settle_replies |
| MCP tool | none |
| CLI | none |
| Emits | thread.updated, thread.closed, message.received |

## Input

```ts
type In = {
  dryRun?: boolean;
  limit?: number;
  cursor?: string;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  chains: number;
  folded: number;
  promoted: number;
  later: number;
  reasons: Record<string, number>;
  messagesMoved: number;
  dryRun: boolean;
  next?: string;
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
    "cursor": "thr_a1b2c3",
    "dryRun": true,
    "idempotencyKey": "idem_1",
    "limit": 1
  },
  "output": {
    "chains": 1,
    "dryRun": true,
    "folded": 1,
    "later": 1,
    "messagesMoved": 1,
    "next": "thr_a1b2c3",
    "promoted": 1,
    "reasons": {}
  }
}
```
