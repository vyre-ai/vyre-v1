# agents.look.set

Turn the daily look on or off. The person only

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
| HTTP | POST /v1/agents/look/set |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  on: boolean;
  zone?: string;
  hide?: boolean;
};
```

## Output

```ts
type Out = {
  on: boolean;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "hide": true,
    "on": true,
    "zone": "example"
  },
  "output": {
    "on": true
  }
}
```
