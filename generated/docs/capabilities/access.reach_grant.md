# access.reach_grant

System: the server lets people into a chat narrowed to some people, or takes them out again; use on one thread only, never called by a person or an agent

| | |
|---|---|
| Module | access |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | view |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/access/reach_grant |
| MCP tool | none |
| CLI | none |
| Emits | grant.created, grant.revoked, access.changed |

## Input

```ts
type In = {
  threadId: string;
  give?: Array<string>;
  revoke?: Array<string>;
};
```

## Output

```ts
type Out = {
  given: number;
  taken: number;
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
    "give": [
      "usr_a1b2c3"
    ],
    "revoke": [
      "usr_a1b2c3"
    ],
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "given": 1,
    "taken": 1
  }
}
```
