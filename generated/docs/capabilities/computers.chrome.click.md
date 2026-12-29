# computers.chrome.click

Click an element by ref or by coordinates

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
| HTTP | POST /v1/computers/chrome/click |
| MCP tool | chrome_click (computer) |
| CLI | none |
| Emits | computer.started |

## Input

```ts
type In = {
  computerId?: string;
  inMyChrome?: boolean;
  tabId?: string;
  ref?: string;
  x?: number;
  y?: number;
  button?: "left" | "right" | "middle";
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
    "button": "left",
    "computerId": "cmt_a1b2c3",
    "inMyChrome": true,
    "ref": "example",
    "step": "example",
    "tabId": "example",
    "x": 1,
    "y": 1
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
    "reopened": true
  }
}
```
