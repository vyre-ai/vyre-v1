# computers.chrome.open

Open a URL, reusing the open tab by default (never one tab per step)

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
| HTTP | POST /v1/computers/chrome/open |
| MCP tool | chrome_open (computer) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  computerId?: string;
  inMyChrome?: boolean;
  url: string;
  newTab?: boolean;
  step?: string;
};
```

## Output

```ts
type Out = {
  reopened?: boolean;
  note?: string;
  tabId?: string;
  url?: string;
  title?: string;
  heldId?: string;
  act?: string;
  downloads?: Array<{
      name: string;
      path: string;
      fileId?: string;
      note?: string;
    }>;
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
    "inMyChrome": true,
    "newTab": true,
    "step": "example",
    "url": "https://example.com"
  },
  "output": {
    "act": "example",
    "downloads": [
      {
        "fileId": "fil_a1b2c3",
        "name": "example",
        "note": "example",
        "path": "Downloads/report.pdf"
      }
    ],
    "heldId": "example",
    "note": "example",
    "reopened": true,
    "tabId": "example",
    "title": "example",
    "url": "example"
  }
}
```
