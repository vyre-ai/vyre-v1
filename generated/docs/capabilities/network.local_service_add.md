# network.local_service_add

Allow one service on this server's own computer or network (an address like http://host.docker.internal:4460, with its port): remote MCP servers and the HTTP step may then reach exactly that, and nothing else private. Cloud metadata addresses are never allowed

| | |
|---|---|
| Module | network |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | server.network |
| Grant level | manage |
| Risk | high |
| Resource | space |
| Gate | authority (system) when gate.by_actor(input) |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/network/local_service_add |
| MCP tool | network_local_service_add (engineer) |
| CLI | none |
| Emits | network.local_service_added |

## Input

```ts
type In = {
  address: string;
  label?: string;
};
```

## Output

```ts
type Out = {
  service: {
    serviceId: string;
    address: string;
    scheme: "http" | "https";
    host: string;
    port: number;
    pathPrefix?: string;
    label?: string;
    addedBy: string;
    addedAt: number;
  };
  added: boolean;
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
    "address": "http://host.docker.internal:4460",
    "label": "example"
  },
  "output": {
    "added": true,
    "service": {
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
  }
}
```
