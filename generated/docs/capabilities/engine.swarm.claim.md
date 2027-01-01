# engine.swarm.claim

May this helper start go past the chat's turn limit because a running swarm covers it (chat.helper.start's own call)

| | |
|---|---|
| Module | engine |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | edit |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | none |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/engine/swarm/claim |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  threadId: string;
  title: string;
  instruction: string;
  key?: string;
};
```

## Output

```ts
type Out = {
  covered: boolean;
  refused?: string;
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
    "instruction": "example",
    "key": "example",
    "threadId": "thr_a1b2c3",
    "title": "example"
  },
  "output": {
    "covered": true,
    "refused": "example"
  }
}
```
