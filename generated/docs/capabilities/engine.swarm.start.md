# engine.swarm.start

Do one job over a long list with many helpers; a person presses Start

| | |
|---|---|
| Module | engine |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | use |
| Risk | low |
| Resource | thread (/threadId) |
| Gate | none |
| Idempotency | none |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/engine/swarm/start |
| MCP tool | start_swarm (chats) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  threadId: string;
  title: string;
  instruction: string;
  items: Array<string>;
  perHelper?: number;
  atOnce?: number;
  maxUsd?: number;
};
```

## Output

```ts
type Out = {
  swarmId: string;
  taskId: string;
  helpers: number;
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
    "atOnce": 1,
    "instruction": "example",
    "items": [
      "example"
    ],
    "maxUsd": 1,
    "perHelper": 1,
    "threadId": "thr_a1b2c3",
    "title": "example"
  },
  "output": {
    "helpers": 1,
    "swarmId": "example",
    "taskId": "tsk_a1b2c3"
  }
}
```
