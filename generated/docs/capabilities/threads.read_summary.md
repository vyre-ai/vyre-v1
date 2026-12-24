# threads.read_summary

The summary of another thread you may read, with the thread it came from; refused for a narrowed thread you are not in

| | |
|---|---|
| Module | chat |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | view |
| Risk | low |
| Resource | thread (/threadId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/threads/read_summary |
| MCP tool | none |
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
  summary: string;
  upToIdx: number;
  updatedAt: number;
  source: string;
  reach: "project" | "people";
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
    "reach": "project",
    "source": "thr_a1b2c3",
    "summary": "example",
    "upToIdx": 1,
    "updatedAt": 1760000000000
  }
}
```
