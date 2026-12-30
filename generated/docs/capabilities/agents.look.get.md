# agents.look.get

Whether the daily look is on, and its latest ideas. The person only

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
| HTTP | POST /v1/agents/look/get |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = Record<string, unknown>;
```

## Output

```ts
type Out = {
  available: boolean;
  work?: boolean;
  on: boolean;
  hidden?: boolean;
  ideas: Array<{
      ideaId: string;
      text: string;
      why: string;
      url?: string;
      mark?: string;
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
  "input": {},
  "output": {
    "available": true,
    "hidden": true,
    "ideas": [
      {
        "ideaId": "example",
        "mark": "example",
        "text": "example",
        "url": "example",
        "why": "example"
      }
    ],
    "on": true,
    "work": true
  }
}
```
