# skills.key_sends

System: which saved key a skill's tool servers would be given by these picks, and where each would go, for the words of the approval. Only the server may ask

| | |
|---|---|
| Module | agents |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | member |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/skills/key_sends |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  skillId: string;
  setup: Record<string, string>;
};
```

## Output

```ts
type Out = {
  sends: Array<{
      key: string;
      host?: string;
      program?: string;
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
    "setup": {},
    "skillId": "sko_a1b2c3"
  },
  "output": {
    "sends": [
      {
        "host": "example",
        "key": "example",
        "program": "example"
      }
    ]
  }
}
```
