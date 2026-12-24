# engine.spend.record_tool

Record the money a paid tool cost, in the chat and project it was spent in (the server's call for a connector's charge)

| | |
|---|---|
| Module | engine |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | edit |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/engine/spend/record_tool |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  tool: string;
  costMicros?: number;
  threadId?: string;
  turnId?: string;
  estimated?: boolean;
  key?: string;
  unknown?: boolean;
  personId?: string;
};
```

## Output

```ts
type Out = {
  recorded: boolean;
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
    "costMicros": 1,
    "estimated": true,
    "key": "example",
    "personId": "usr_a1b2c3",
    "threadId": "thr_a1b2c3",
    "tool": "example",
    "turnId": "trn_a1b2c3",
    "unknown": true
  },
  "output": {
    "recorded": true
  }
}
```
