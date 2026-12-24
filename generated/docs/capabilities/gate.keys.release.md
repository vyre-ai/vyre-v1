# gate.keys.release

Free a call that began and never said how it ended, after looking on the other side: the same call may then be made again

| | |
|---|---|
| Module | gate |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | policy.manage |
| Grant level | manage |
| Risk | high |
| Resource | space |
| Gate | authority (keys) when gate.by_actor(input) |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/gate/keys/release |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  keyId: string;
  startedAt: number;
};
```

## Output

```ts
type Out = {
  released: boolean;
  capability: string;
  askedBy: string;
  startedAt: number;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "keyId": "example",
    "startedAt": 1
  },
  "output": {
    "askedBy": "example",
    "capability": "example",
    "released": true,
    "startedAt": 1
  }
}
```
