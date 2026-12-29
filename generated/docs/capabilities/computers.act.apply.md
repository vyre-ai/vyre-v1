# computers.act.apply

Do an act on an agent's own computer: it runs, is logged, and is done once per key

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
| Idempotency | key |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/computers/act/apply |
| MCP tool | none |
| CLI | none |
| Emits | computer.started |

## Input

```ts
type In = {
  computerId?: string;
  inMyChrome?: boolean;
  tabId?: string;
  tool: string;
  args: Record<string, unknown>;
  page?: string;
  judged?: string;
  label?: string;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  answer: unknown;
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
    "args": {},
    "computerId": "cmt_a1b2c3",
    "idempotencyKey": "idem_1",
    "inMyChrome": true,
    "judged": "example",
    "label": "example",
    "page": "example",
    "tabId": "example",
    "tool": "example"
  },
  "output": {
    "answer": {}
  }
}
```
