# threads.fold

System: fold a short, quiet reply chain into the thread it hangs under. Its messages keep their ids and move to the end of the parent, each quoting what it answered; the old thread stays as a tombstone that points to the parent. dryRun says what would happen and writes nothing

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
| HTTP | POST /v1/threads/fold |
| MCP tool | none |
| CLI | none |
| Emits | thread.updated, thread.closed |

## Input

```ts
type In = {
  threadId: string;
  dryRun?: boolean;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  action: "fold" | "promote" | "later" | "settled";
  reasons?: Array<"long" | "open_block" | "open_wait" | "open_turn" | "linked" | "other_people" | "other_agents">;
  messages?: number;
  dryRun: boolean;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input
- validation.not_found
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "dryRun": true,
    "idempotencyKey": "idem_1",
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "action": "fold",
    "dryRun": true,
    "messages": 1,
    "reasons": [
      "long"
    ]
  }
}
```
