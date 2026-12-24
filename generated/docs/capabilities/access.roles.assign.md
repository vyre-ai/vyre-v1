# access.roles.assign

Give a role to a person, group or agent (agents never get Owner or Admin)

| | |
|---|---|
| Module | access |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | access.manage |
| Grant level | view |
| Risk | medium |
| Resource | space |
| Gate | admit when gate.by_actor(input) |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/access/roles/assign |
| MCP tool | access_roles_assign (engineer) |
| CLI | none |
| Emits | access.changed |

## Input

```ts
type In = {
  subject: {
    kind: "person" | "agent" | "actor" | "service" | "group";
    id: string;
  };
  roleId: string;
};
```

## Output

```ts
type Out = {
  roles: Array<string>;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.limit
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "roleId": "rol_a1b2c3",
    "subject": {
      "id": "usr_a1b2c3",
      "kind": "person"
    }
  },
  "output": {
    "roles": [
      "rol_a1b2c3"
    ]
  }
}
```
