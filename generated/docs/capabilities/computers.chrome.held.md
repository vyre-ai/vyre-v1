# computers.chrome.held

The open held cards in your own Chrome: each one's id, kind, agent, site, words, the requests it stands for (method, host, path) and when it ends

| | |
|---|---|
| Module | computers |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | computers.use |
| Grant level | view |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/computers/chrome/held |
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
  connected: boolean;
  cards: Array<{
      id: string;
      kind: "send" | "payment" | "delete" | "script";
      agent: {
        id: string;
        name: string;
      };
      site: string;
      why: string;
      summary: string;
      requests: Array<{
          method: string;
          host: string;
          path: string;
          other: boolean;
        }>;
      expires: number;
      digest: string;
      taskId?: string;
      holdId?: string;
    }>;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- rate_limit.exceeded
- validation.bad_input

## Example

```json
{
  "name": "example",
  "input": {},
  "output": {
    "cards": [
      {
        "agent": {
          "id": "example",
          "name": "example"
        },
        "digest": "example",
        "expires": 1760000000000,
        "holdId": "hld_a1b2c3",
        "id": "example",
        "kind": "send",
        "requests": [
          {
            "host": "example",
            "method": "example",
            "other": true,
            "path": "example"
          }
        ],
        "site": "example",
        "summary": "example",
        "taskId": "tsk_a1b2c3",
        "why": "example"
      }
    ],
    "connected": true
  }
}
```
