# numbers.mine

Your own meaning for a number, used only for your own answers; leave sentence and rule out to drop it

| | |
|---|---|
| Module | numbers |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | member |
| Risk | medium |
| Resource | space |
| Gate | authority (data) when gate.after_outside(input) |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/numbers/mine |
| MCP tool | numbers_mine (records, deferred) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  name: string;
  sentence?: string;
  rule?: {
    kind: "records" | "typed" | "tasks";
    type?: string;
    filter?: unknown;
    by?: string;
    sum?: string;
  };
};
```

## Output

```ts
type Out = {
  ok: boolean;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "name": "booked call",
    "rule": {
      "by": "example",
      "filter": {},
      "kind": "records",
      "sum": "example",
      "type": "meeting"
    },
    "sentence": "A call the client agreed to, counted on the day of the call"
  },
  "output": {
    "ok": true
  }
}
```
