# gate.agent_lines.get

An agent's two lists for the person looking: what it does by itself and what it asks first, one line each

| | |
|---|---|
| Module | gate |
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
| HTTP | POST /v1/gate/agent_lines/get |
| MCP tool | gate_agent_lines_get (engineer) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  agentId: string;
};
```

## Output

```ts
type Out = {
  lines: Array<{
      act: string;
      title: string;
      asks: boolean;
      locked?: string;
      until?: number;
      still?: string;
    }>;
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
    "agentId": "agt_a1b2c3"
  },
  "output": {
    "lines": [
      {
        "act": "example",
        "asks": true,
        "locked": "example",
        "still": "example",
        "title": "example",
        "until": 1760000000000
      }
    ]
  }
}
```
