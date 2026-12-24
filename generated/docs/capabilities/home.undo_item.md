# home.undo_item

Undo one item of my digest through the decision's own undo (the run it names): only the undos the digest may carry run, and the run's own rules decide whether I may

| | |
|---|---|
| Module | home |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | use |
| Risk | high |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/home/undo_item |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  digestId: string;
  index: number;
};
```

## Output

```ts
type Out = {
  undone: boolean;
  result?: unknown;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.on_hold
- validation.bad_input
- validation.not_found
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "digestId": "dgs_a1b2c3",
    "index": 1
  },
  "output": {
    "result": {},
    "undone": true
  }
}
```
