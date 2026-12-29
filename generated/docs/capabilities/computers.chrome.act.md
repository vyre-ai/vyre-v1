# computers.chrome.act

Click, hover, press, select, scroll or check an element; a send, post or payment is held and returns an id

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
| HTTP | POST /v1/computers/chrome/act |
| MCP tool | chrome_act (computer) |
| CLI | none |
| Emits | computer.started |

## Input

```ts
type In = {
  computerId?: string;
  inMyChrome?: boolean;
  tabId?: string;
  ref?: string;
  action: "click" | "double_click" | "hover" | "press" | "select" | "scroll" | "check" | "uncheck" | "focus";
  value?: string;
  step?: string;
};
```

## Output

```ts
type Out = {
  reopened?: boolean;
  note?: string;
  ok: boolean;
  heldId?: string;
  act?: string;
  snapshot?: string;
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
    "action": "click",
    "computerId": "cmt_a1b2c3",
    "inMyChrome": true,
    "ref": "example",
    "step": "example",
    "tabId": "example",
    "value": "example"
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
    "ok": true,
    "reopened": true,
    "snapshot": "example"
  }
}
```
