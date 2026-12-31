# projects.board.get

The project's live board. how: what a program is. broke: why it failed

| | |
|---|---|
| Module | projects |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | view |
| Risk | low |
| Resource | project (/projectId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/projects/board/get |
| MCP tool | projects_board_get (records) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  projectId: string;
};
```

## Output

```ts
type Out = {
  how: string;
  board?: {
    version: number;
    program: string;
    by: string;
    at: number;
    broke?: "error" | "slow" | "big" | "bad";
  };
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
    "projectId": "prj_a1b2c3"
  },
  "output": {
    "board": {
      "at": 1760000000000,
      "broke": "error",
      "by": "example",
      "program": "example",
      "version": 1
    },
    "how": "example"
  }
}
```
