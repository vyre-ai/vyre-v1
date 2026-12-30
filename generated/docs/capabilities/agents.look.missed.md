# agents.look.missed

Note what the look should have told the person. The person only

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
| Idempotency | key |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/agents/look/missed |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  text: string;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  saved: boolean;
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
    "idempotencyKey": "idem_1",
    "text": "example"
  },
  "output": {
    "saved": true
  }
}
```
