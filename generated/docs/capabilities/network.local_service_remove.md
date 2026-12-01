# network.local_service_remove

Stop allowing one service on this server's own computer or network

| | |
|---|---|
| Module | network |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | server.network |
| Grant level | manage |
| Risk | high |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/network/local_service_remove |
| MCP tool | network_local_service_remove (engineer) |
| CLI | none |
| Emits | network.local_service_removed |

## Input

```ts
type In = {
  serviceId: string;
};
```

## Output

```ts
type Out = {
  removed: boolean;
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
    "serviceId": "example"
  },
  "output": {
    "removed": true
  }
}
```
