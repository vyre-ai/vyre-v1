# network.local_services

The services on this server's own computer or network that a Space admin allowed remote MCP servers and the HTTP step to reach

| | |
|---|---|
| Module | network |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | server.network |
| Grant level | view |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/network/local_services |
| MCP tool | network_local_services (engineer) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = Record<string, unknown>;
```

## Output

```ts
type Out = {
  services: Array<{
      serviceId: string;
      address: string;
      scheme: "http" | "https";
      host: string;
      port: number;
      pathPrefix?: string;
      label?: string;
      addedBy: string;
      addedAt: number;
    }>;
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
  "input": {},
  "output": {
    "services": [
      {
        "addedAt": 1760000000000,
        "addedBy": "example",
        "address": "http://host.docker.internal:4460",
        "host": "example",
        "label": "example",
        "pathPrefix": "example",
        "port": 1,
        "scheme": "http",
        "serviceId": "example"
      }
    ]
  }
}
```
