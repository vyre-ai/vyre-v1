# forum.follow

Follow or mute a topic or a project

| | |
|---|---|
| Module | forum |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | member |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | patch |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/forum/follow |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  topicId?: string;
  projectId?: string;
  state: "follow" | "mute" | "none";
};
```

## Output

```ts
type Out = {
  state: "follow" | "mute" | "none";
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
    "state": "follow",
    "topicId": "top_a1b2c3"
  },
  "output": {
    "state": "follow"
  }
}
```
