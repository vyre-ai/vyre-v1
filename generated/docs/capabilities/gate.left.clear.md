# gate.left.clear

Take lines off your own list of what agents left undone. Nothing is done or allowed by it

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
| HTTP | POST /v1/gate/left/clear |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  ids: Array<string>;
};
```

## Output

```ts
type Out = {
  cleared: number;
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
    "ids": [
      "lft_a1b2c3"
    ]
  },
  "output": {
    "cleared": 1
  }
}
```
