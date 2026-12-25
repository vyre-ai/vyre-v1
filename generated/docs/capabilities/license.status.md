# license.status

The Space's license: state, who it is for, seats, when it ends, the notice to show, and what activation sends

| | |
|---|---|
| Module | settings |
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
| HTTP | POST /v1/license/status |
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
  state: "none" | "active" | "grace" | "lapsed" | "dev" | "free";
  customer?: string;
  seats?: number;
  features: Array<string>;
  expiresAt?: number;
  graceDaysLeft?: number;
  notice?: string;
  spaceKey: string;
  sends: string;
  lastTry?: {
    at: number;
    ok: boolean;
    text: string;
  };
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
    "customer": "example",
    "expiresAt": 1760000000000,
    "features": [
      "example"
    ],
    "graceDaysLeft": 1,
    "lastTry": {
      "at": 1760000000000,
      "ok": true,
      "text": "example"
    },
    "notice": "example",
    "seats": 1,
    "sends": "example",
    "spaceKey": "example",
    "state": "none"
  }
}
```
