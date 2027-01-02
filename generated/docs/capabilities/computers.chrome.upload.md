# computers.chrome.upload

Put a file from Files into a web page's upload box, by file id (never a path). The person approves first. Then press the page's button to send

| | |
|---|---|
| Module | computers |
| Version | 1 (since 1.0.0) |
| Effects | outward |
| Permission | computers.use |
| Grant level | use |
| Risk | high |
| Resource | computer (/computerId) |
| Gate | send |
| Idempotency | key |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/computers/chrome/upload |
| MCP tool | chrome_upload (computer) |
| CLI | none |
| Emits | computer.started |

## Input

```ts
type In = {
  computerId?: string;
  tabId?: string;
  fileId: string;
  site: string;
  ref?: string;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  reopened?: boolean;
  note?: string;
  ok: boolean;
  name: string;
  size: number;
  field?: string;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- provider.network
- provider.unavailable
- timeout.deadline
- validation.bad_input
- validation.not_found
- validation.too_large

## Example

```json
{
  "name": "example",
  "input": {
    "computerId": "cmt_a1b2c3",
    "fileId": "fil_a1b2c3",
    "idempotencyKey": "idem_1",
    "ref": "example",
    "site": "jobs.acme.com",
    "tabId": "example"
  },
  "output": {
    "field": "example",
    "name": "example",
    "note": "example",
    "ok": true,
    "reopened": true,
    "size": 1
  }
}
```
