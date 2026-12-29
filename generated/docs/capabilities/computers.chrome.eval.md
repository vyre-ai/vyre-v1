# computers.chrome.eval

Run a JavaScript expression in the page and return the result, with no network and no navigation (a script that needs the network is chrome_eval_net). In your own Chrome the person approves it first

| | |
|---|---|
| Module | computers |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | computers.use |
| Grant level | edit |
| Risk | high |
| Resource | computer (/computerId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | sensitive |
| Team Space only | no |
| HTTP | POST /v1/computers/chrome/eval |
| MCP tool | chrome_eval (computer) |
| CLI | none |
| Emits | computer.started |

## Input

```ts
type In = {
  computerId?: string;
  inMyChrome?: boolean;
  tabId?: string;
  expression: string;
  step?: string;
};
```

## Output

```ts
type Out = {
  reopened?: boolean;
  note?: string;
  result?: unknown;
  heldId?: string;
  act?: string;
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
    "expression": "example",
    "inMyChrome": true,
    "step": "example",
    "tabId": "example"
  },
  "output": {
    "act": "example",
    "heldId": "example",
    "note": "example",
    "reopened": true,
    "result": {}
  }
}
```
