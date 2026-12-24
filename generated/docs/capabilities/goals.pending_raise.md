# goals.pending_raise

System: the goal and the exact amount its budget would rise to when this budget card is moved to Done, read from the goal's own record, for the words of the approval. Only the server may ask

| | |
|---|---|
| Module | goals |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | member |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/goals/pending_raise |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  taskId: string;
};
```

## Output

```ts
type Out = {
  goal?: string;
  toMicros?: number;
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
    "taskId": "tsk_a1b2c3"
  },
  "output": {
    "goal": "example",
    "toMicros": 1
  }
}
```
