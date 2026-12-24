# threads.assign_project

System: put old chats under their projects from what the other modules say. The first of the seven ways a chat reached a project wins; a chat that already has another project keeps it and the clash is returned. undo takes the project off again; dryRun counts and writes nothing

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
| HTTP | POST /v1/threads/assign_project |
| MCP tool | none |
| CLI | none |
| Emits | thread.updated |

## Input

```ts
type In = {
  links: Array<{
      pointer: number;
      projectId: string;
      channelId?: string;
      recordId?: string;
      taskId?: string;
      threadId?: string;
      reach?: "project" | "people";
    }>;
  dryRun?: boolean;
  undo?: boolean;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  linked: number;
  unchanged: number;
  conflicts: Array<{
      threadId: string;
      kept: string;
      other: string;
      pointer: number;
    }>;
  empty: number;
  dryRun: boolean;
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
    "dryRun": true,
    "idempotencyKey": "idem_1",
    "links": [
      {
        "channelId": "chn_a1b2c3",
        "pointer": 1,
        "projectId": "prj_a1b2c3",
        "reach": "project",
        "recordId": "rec_a1b2c3",
        "taskId": "tsk_a1b2c3",
        "threadId": "thr_a1b2c3"
      }
    ],
    "undo": true
  },
  "output": {
    "conflicts": [
      {
        "kept": "prj_a1b2c3",
        "other": "prj_a1b2c3",
        "pointer": 1,
        "threadId": "thr_a1b2c3"
      }
    ],
    "dryRun": true,
    "empty": 1,
    "linked": 1,
    "unchanged": 1
  }
}
```
