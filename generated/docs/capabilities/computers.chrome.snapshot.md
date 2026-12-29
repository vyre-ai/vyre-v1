# computers.chrome.snapshot

Read the page as an accessibility tree with element refs; prefer this over screenshots

| | |
|---|---|
| Module | computers |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | computers.use |
| Grant level | view |
| Risk | low |
| Resource | computer (/computerId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/computers/chrome/snapshot |
| MCP tool | chrome_snapshot (computer) |
| CLI | none |
| Emits | computer.started |

## Input

```ts
type In = {
  computerId?: string;
  inMyChrome?: boolean;
  tabId?: string;
  selector?: string;
  format?: "tree" | "text";
};
```

## Output

```ts
type Out = {
  reopened?: boolean;
  note?: string;
  url: string;
  title: string;
  tree: string;
  truncated: boolean;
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
    "format": "tree",
    "inMyChrome": true,
    "selector": "example",
    "tabId": "example"
  },
  "output": {
    "note": "example",
    "reopened": true,
    "title": "example",
    "tree": "example",
    "truncated": true,
    "url": "example"
  }
}
```
