# engine.checkpoint.set

A person sets how long one turn may run before it stops to ask, for the Space or one project, or removes the ceiling. Never an agent's: its call is held for a person

| | |
|---|---|
| Module | engine |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | ai.spend |
| Grant level | manage |
| Risk | medium |
| Resource | space |
| Gate | spend_raise when actor.kind != 'person' |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/engine/checkpoint/set |
| MCP tool | none |
| CLI | none |
| Emits | checkpoint.rule_changed |

## Input

```ts
type In = {
  scope: "space" | "project";
  scopeId?: string;
  steps?: number;
  tokens?: number;
  off?: boolean;
  clear?: boolean;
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
- permission.role_lacks_permission
- validation.bad_input

## Example

```json
{
  "name": "example",
  "input": {
    "clear": true,
    "off": true,
    "scope": "space",
    "scopeId": "example",
    "steps": 1,
    "tokens": 1
  },
  "output": {
    "saved": true
  }
}
```
