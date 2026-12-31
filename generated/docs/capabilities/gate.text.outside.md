# gate.text.outside

System: which of these things came from outside the Space. Only the server and its modules may ask

| | |
|---|---|
| Module | gate |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | view |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/gate/text/outside |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  ids: Array<string>;
  toLeaveOut?: boolean;
};
```

## Output

```ts
type Out = {
  outside: Array<string>;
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
      "example"
    ],
    "toLeaveOut": true
  },
  "output": {
    "outside": [
      "example"
    ]
  }
}
```
