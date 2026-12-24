# chat.transcript.brief

One page of a chat, built by code with keys removed: the job, the person's own words, what failed and where it stopped. A person copies it elsewhere; an agent gets it after a change of model

| | |
|---|---|
| Module | chat |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | view |
| Risk | low |
| Resource | thread (/threadId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/chat/transcript/brief |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  threadId: string;
  forAgent?: boolean;
};
```

## Output

```ts
type Out = {
  text: string;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "forAgent": true,
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "text": "example"
  }
}
```
