# computers.chrome.inspect

Inspect one element: attributes, computed text, box and role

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
| HTTP | POST /v1/computers/chrome/inspect |
| MCP tool | chrome_inspect (computer) |
| CLI | none |
| Emits | computer.started |

## Input

```ts
type In = {
  computerId?: string;
  inMyChrome?: boolean;
  tabId?: string;
  ref: string;
};
```

## Output

```ts
type Out = {
  reopened?: boolean;
  note?: string;
  element: Record<string, unknown>;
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
    "ref": "example",
    "tabId": "example"
  },
  "output": {
    "element": {},
    "note": "example",
    "reopened": true
  }
}
```
