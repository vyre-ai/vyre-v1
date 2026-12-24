# goals.quiet_until

Until when a notice about this task or chat waits because its goal is in its quiet hours. Empty when it may go out now, when it belongs to no goal, or when the caller may not see the goal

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
| HTTP | POST /v1/goals/quiet_until |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  personId: string;
  taskId?: string;
  threadId?: string;
};
```

## Output

```ts
type Out = {
  until?: number;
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
    "personId": "usr_a1b2c3",
    "taskId": "tsk_a1b2c3",
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "until": 1760000000000
  }
}
```
