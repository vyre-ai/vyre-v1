# mail.matter

System: who an email would really go to, and under which subjects, so its matter can be taken. Only the server may call it

| | |
|---|---|
| Module | mail |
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
| HTTP | POST /v1/mail/matter |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  send: unknown;
};
```

## Output

```ts
type Out = {
  to: Array<string>;
  subjects: Array<string>;
  sendAt?: number;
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
    "send": {}
  },
  "output": {
    "sendAt": 1760000000000,
    "subjects": [
      "example"
    ],
    "to": [
      "example"
    ]
  }
}
```
