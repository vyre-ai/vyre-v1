# projects.board.broke

The live board could not be shown to the person looking; its lead is told once for each version

| | |
|---|---|
| Module | projects |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | view |
| Risk | medium |
| Resource | project (/projectId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/projects/board/broke |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  projectId: string;
  version: number;
  why: "error" | "slow" | "big" | "bad";
};
```

## Output

```ts
type Out = {
  told: boolean;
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
    "projectId": "prj_a1b2c3",
    "version": 1,
    "why": "error"
  },
  "output": {
    "told": true
  }
}
```
