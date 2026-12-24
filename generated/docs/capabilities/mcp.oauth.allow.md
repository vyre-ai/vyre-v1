# mcp.oauth.allow

A person allows an app to join: it becomes an agent they own, acting for them, and only the tab that asked can collect the sign-in

| | |
|---|---|
| Module | mcp |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | member |
| Risk | high |
| Resource | space |
| Gate | authority (keys) when gate.by_actor(input) |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/mcp/oauth/allow |
| MCP tool | none |
| CLI | none |
| Emits | mcp.client_allowed, mcp.setup_changed |

## Input

```ts
type In = {
  code: string;
  setup?: boolean;
};
```

## Output

```ts
type Out = {
  agentId: string;
  name: string;
  setup?: boolean;
  expiresAt?: number;
};
```

## Errors

- auth.expired
- internal.unexpected
- permission.above_clearance
- permission.limit
- permission.no_grant
- validation.bad_input
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "code": "482113",
    "setup": true
  },
  "output": {
    "agentId": "agt_a1b2c3",
    "expiresAt": 1760000000000,
    "name": "example",
    "setup": true
  }
}
```
