# gate.judge

System: does a step plainly do what the person asked? A small model on their AI account answers, and the Gate hook asks it for a few steps only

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
| Idempotency | none |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/gate/judge |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  threadId: string;
  agentId: string;
  capability: string;
  step: string;
};
```

## Output

```ts
type Out = {
  allow: boolean;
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
    "capability": "example",
    "step": "example",
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "allow": true
  }
}
```
