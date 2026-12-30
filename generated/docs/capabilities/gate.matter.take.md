# gate.matter.take

System: an agent takes a matter before its message leaves, so two agents do not answer one person about one thing. Only the server may call it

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
| HTTP | POST /v1/gate/matter/take |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  people: Array<Array<string>>;
  subjects: Array<string>;
  agentId: string;
  threadId?: string;
  sendAt?: number;
  person?: string;
  yes?: boolean;
  peek?: boolean;
};
```

## Output

```ts
type Out = {
  result: "ok" | "asks" | "taken";
  attempt?: string;
  agentId?: string;
  address?: string;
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
    "peek": true,
    "people": [
      [
        "example"
      ]
    ],
    "person": "usr_a1b2c3",
    "sendAt": 1760000000000,
    "subjects": [
      "example"
    ],
    "threadId": "thr_a1b2c3",
    "yes": true
  },
  "output": {
    "address": "example",
    "agentId": "agt_a1b2c3",
    "attempt": "example",
    "result": "ok"
  }
}
```
