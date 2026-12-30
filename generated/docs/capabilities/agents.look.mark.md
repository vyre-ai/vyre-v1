# agents.look.mark

Say how good an idea was. The person only

| | |
|---|---|
| Module | agents |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | member |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/agents/look/mark |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  ideaId: string;
  mark: "useful" | "knew" | "wrong" | "no";
};
```

## Output

```ts
type Out = {
  marked: boolean;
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
    "ideaId": "example",
    "mark": "useful"
  },
  "output": {
    "marked": true
  }
}
```
