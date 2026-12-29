# computers.chrome.tabs

List, find, use, open or close tabs. find: tabs already open for a site; a tab that was not yours is never closed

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
| Idempotency | none |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/computers/chrome/tabs |
| MCP tool | chrome_tabs (computer) |
| CLI | none |
| Emits | computer.started |

## Input

```ts
type In = {
  computerId?: string;
  inMyChrome?: boolean;
  action: "list" | "use" | "find" | "new" | "close";
  tabId?: string;
  url?: string;
  site?: string;
};
```

## Output

```ts
type Out = {
  reopened?: boolean;
  note?: string;
  tabs?: Array<{
      tabId: string;
      url: string;
      title: string;
      active: boolean;
    }>;
  heldId?: string;
  act?: string;
  why?: string;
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
    "action": "list",
    "computerId": "cmt_a1b2c3",
    "inMyChrome": true,
    "site": "example",
    "tabId": "example",
    "url": "example"
  },
  "output": {
    "act": "example",
    "heldId": "example",
    "note": "example",
    "reopened": true,
    "tabs": [
      {
        "active": true,
        "tabId": "example",
        "title": "example",
        "url": "example"
      }
    ],
    "why": "example"
  }
}
```
