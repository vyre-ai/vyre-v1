# home.page

Everything the first screen of Home, one chat or one project reads, gathered in one call for a slow connection

| | |
|---|---|
| Module | home |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | view |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/home/page |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  page: "home" | "chat" | "project";
  threadId?: string;
  projectId?: string;
  tzOffsetMin?: number;
};
```

## Output

```ts
type Out = {
  answers: Array<{
      cap: string;
      input: unknown;
      data: unknown;
    }>;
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
    "page": "home",
    "projectId": "prj_a1b2c3",
    "threadId": "thr_a1b2c3",
    "tzOffsetMin": 1
  },
  "output": {
    "answers": [
      {
        "cap": "example",
        "data": {},
        "input": {}
      }
    ]
  }
}
```
