# license.activate

Activate this Space with a license code from Vyre (sends only the code, the Space's public key, the seat count and the version)

| | |
|---|---|
| Module | settings |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | server.update |
| Grant level | manage |
| Risk | medium |
| Resource | space |
| Gate | authority (system) when gate.by_actor(input) |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/license/activate |
| MCP tool | none |
| CLI | none |
| Emits | license.changed |

## Input

```ts
type In = {
  code: string;
};
```

## Output

```ts
type Out = {
  state: "none" | "active" | "grace" | "lapsed" | "dev" | "free";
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
    "code": "examplexxxxxxxxx"
  },
  "output": {
    "state": "none"
  }
}
```
