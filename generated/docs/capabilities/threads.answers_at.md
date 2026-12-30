# threads.answers_at

Where an alarm set in this chat would answer now: the chat by name and whether others read it, or that it goes to a new chat. A chat the answer can not go to is not named

| | |
|---|---|
| Module | chat |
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
| HTTP | POST /v1/threads/answers_at |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  threadId: string;
  agentId: string;
};
```

## Output

```ts
type Out = {
  newChat: boolean;
  threadId?: string;
  name?: string;
  shared?: boolean;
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
    "agentId": "agt_a1b2c3",
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "name": "Weekend cooking",
    "newChat": true,
    "shared": true,
    "threadId": "thr_a1b2c3"
  }
}
```
