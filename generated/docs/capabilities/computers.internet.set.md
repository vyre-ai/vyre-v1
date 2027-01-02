# computers.internet.set

Send every agent computer and terminal out through a proxy you paste (a person who administers the Space)

| | |
|---|---|
| Module | computers |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | policy.manage |
| Grant level | manage |
| Risk | high |
| Resource | space |
| Gate | none |
| Idempotency | key |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/computers/internet/set |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  address: string;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  on: boolean;
  canChange: boolean;
  hasLogin: boolean;
  address?: string;
  problem?: string;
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
    "address": "http://user:password@gate.example.com:8000",
    "idempotencyKey": "idem_1"
  },
  "output": {
    "address": "example",
    "canChange": true,
    "hasLogin": true,
    "on": true,
    "problem": "example"
  }
}
```
