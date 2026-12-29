# computers.chrome.fill

Fill form fields; values may be #Handle.field references the vault substitutes at the last moment

| | |
|---|---|
| Module | computers |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | computers.use |
| Grant level | edit |
| Risk | medium |
| Resource | computer (/computerId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/computers/chrome/fill |
| MCP tool | chrome_fill (computer) |
| CLI | none |
| Emits | computer.started |

## Input

```ts
type In = {
  computerId?: string;
  inMyChrome?: boolean;
  tabId?: string;
  fields: Array<{
      ref: string;
      value: string;
    }>;
  step?: string;
};
```

## Output

```ts
type Out = {
  reopened?: boolean;
  note?: string;
  ok: boolean;
  filled: number;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- provider.unavailable
- timeout.deadline
- validation.bad_input
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "computerId": "cmt_a1b2c3",
    "fields": [
      {
        "ref": "example",
        "value": "example"
      }
    ],
    "inMyChrome": true,
    "step": "example",
    "tabId": "example"
  },
  "output": {
    "filled": 1,
    "note": "example",
    "ok": true,
    "reopened": true
  }
}
```
