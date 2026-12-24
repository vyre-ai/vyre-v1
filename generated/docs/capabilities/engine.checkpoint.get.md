# engine.checkpoint.get

The ceiling on one turn that applies to a chat: its project's rule, else the Space's, else the default of 200 steps or 2,000,000 tokens. At it the turn stops and asks the person whether to go on

| | |
|---|---|
| Module | engine |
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
| HTTP | POST /v1/engine/checkpoint/get |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  threadId?: string;
  model?: string;
};
```

## Output

```ts
type Out = {
  steps: number;
  tokens: number;
  off: boolean;
  from: "default" | "space" | "project";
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
    "model": "example",
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "from": "default",
    "off": true,
    "steps": 1,
    "tokens": 1
  }
}
```
