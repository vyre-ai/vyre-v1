# watchdog.rules.add

Give the Watchdog a rule in plain words, for a project, one chat, or the whole Space when neither is named

| | |
|---|---|
| Module | watchdog |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | member |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | key |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/watchdog/rules/add |
| MCP tool | none |
| CLI | none |
| Emits | watchdog.rule_added |

## Input

```ts
type In = {
  text: string;
  projectId?: string;
  threadId?: string;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  rule: {
    ruleId: string;
    scope: "space" | "project" | "thread";
    projectId?: string;
    threadId?: string;
    text: string;
    checks: string;
    by: string;
    state: "new" | "ok" | "broken" | "unreadable";
    createdAt: number;
  };
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input
- validation.not_found
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "idempotencyKey": "idem_1",
    "projectId": "prj_a1b2c3",
    "text": "Tell me if spending passes $300 in a day",
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "rule": {
      "by": "usr_a1b2c3",
      "checks": "Spending in this project is more than $300 in one day",
      "createdAt": 1760000000000,
      "projectId": "prj_a1b2c3",
      "ruleId": "wdr_a1b2c3",
      "scope": "space",
      "state": "new",
      "text": "example",
      "threadId": "thr_a1b2c3"
    }
  }
}
```
