# gate.check

System: an agent read outside words and takes a serious step. A small model on their AI account looks whether a stranger's text could have talked it into it. Only the server may call it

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
| HTTP | POST /v1/gate/check |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  threads: Array<string>;
  person: string;
  agentId: string;
  capability: string;
  step: string;
  passes: boolean;
  clean: boolean;
  line: string;
  general?: boolean;
  lock?: boolean;
};
```

## Output

```ts
type Out = {
  verdict: "go" | "stop" | "ask";
  saidYes?: boolean;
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
    "clean": true,
    "general": true,
    "line": "example",
    "lock": true,
    "passes": true,
    "person": "usr_a1b2c3",
    "step": "example",
    "threads": [
      "thr_a1b2c3"
    ]
  },
  "output": {
    "saidYes": true,
    "verdict": "go"
  }
}
```
