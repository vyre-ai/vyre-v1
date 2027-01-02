# engine.jobs.read

The steps of the jobs you finished here, with what each was given. For: keep this, save it as a skill, do this every week

| | |
|---|---|
| Module | engine |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | use |
| Risk | low |
| Resource | thread (/threadId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/engine/jobs/read |
| MCP tool | job_steps (chats) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  threadId: string;
};
```

## Output

```ts
type Out = {
  jobs: Array<{
      turnId: string;
      at: number;
      asked: string;
      steps: Array<{
          tool: string;
          ok: boolean;
          input?: unknown;
        }>;
    }>;
  next: string;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "jobs": [
      {
        "asked": "example",
        "at": 1760000000000,
        "steps": [
          {
            "input": {},
            "ok": true,
            "tool": "example"
          }
        ],
        "turnId": "example"
      }
    ],
    "next": "example"
  }
}
```
