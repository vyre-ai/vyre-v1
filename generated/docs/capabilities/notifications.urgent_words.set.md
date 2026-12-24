# notifications.urgent_words.set

Set the words I say are urgent ("Tidewater"), at most 20; urgent is otherwise decided by code (L58), never by a model or a sender

| | |
|---|---|
| Module | notifications |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | use |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/notifications/urgent_words/set |
| MCP tool | none |
| CLI | none |
| Emits | notification.rules_changed |

## Input

```ts
type In = {
  words: Array<string>;
};
```

## Output

```ts
type Out = {
  words: Array<string>;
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
    "words": [
      "example"
    ]
  },
  "output": {
    "words": [
      "example"
    ]
  }
}
```
