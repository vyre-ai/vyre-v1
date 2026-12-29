# goals.of_task

System: the project whose goal a task works for, also for a task under one of the goal's tasks; nothing when it is no goal's. What the work in the task's chat costs is counted there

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
| HTTP | POST /v1/goals/of_task |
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
  projectId?: string;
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
    "projectId": "prj_a1b2c3"
  }
}
```
