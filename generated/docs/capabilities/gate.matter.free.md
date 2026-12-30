# gate.matter.free

Let any agent write to this address again. A person only

| | |
|---|---|
| Module | gate |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | view |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/gate/matter/free |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  address: string;
};
```

## Output

```ts
type Out = {
  freed: number;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input

## Example

```json
{
  "name": "example",
  "input": {
    "address": "example"
  },
  "output": {
    "freed": 1
  }
}
```
