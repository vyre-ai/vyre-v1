# projects.board.set

Set the board everybody on the project sees (null: remove). Lead or manager only. Read projects.board.get first: how says what to write

| | |
|---|---|
| Module | projects |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | edit |
| Risk | medium |
| Resource | project (/projectId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/projects/board/set |
| MCP tool | projects_board_set (records) |
| CLI | none |
| Emits | project.board_set |

## Input

```ts
type In = {
  projectId: string;
  program: string | null;
};
```

## Output

```ts
type Out = {
  version?: number;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input
- validation.not_found
- validation.too_large

## Example

```json
{
  "name": "example",
  "input": {
    "program": "example",
    "projectId": "prj_a1b2c3"
  },
  "output": {
    "version": 1
  }
}
```
