# computers.chrome.size

Set one tab's page width, height and zoom (width and height 200 to 4000, zoom 25 to 500 percent), or reset it to the default size

| | |
|---|---|
| Module | computers |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | computers.use |
| Grant level | edit |
| Risk | low |
| Resource | computer (/computerId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/computers/chrome/size |
| MCP tool | chrome_size (computer) |
| CLI | none |
| Emits | computer.started |

## Input

```ts
type In = {
  computerId?: string;
  inMyChrome?: boolean;
  tabId?: string;
  width?: number;
  height?: number;
  zoom?: number;
  reset?: boolean;
};
```

## Output

```ts
type Out = {
  reopened?: boolean;
  note?: string;
  width: number;
  height: number;
  zoom: number;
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
    "height": 200,
    "inMyChrome": true,
    "reset": true,
    "tabId": "example",
    "width": 200,
    "zoom": 25
  },
  "output": {
    "height": 1,
    "note": "example",
    "reopened": true,
    "width": 1,
    "zoom": 1
  }
}
```
