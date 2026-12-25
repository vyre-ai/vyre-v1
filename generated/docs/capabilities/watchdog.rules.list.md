# watchdog.rules.list

The rules that hold here, and the wider ones you may see

| | |
|---|---|
| Module | watchdog |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | member |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/watchdog/rules/list |
| MCP tool | watchdog_rules_list (automations, deferred) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  projectId?: string;
  threadId?: string;
};
```

## Output

```ts
type Out = {
  rules: Array<{
      ruleId: string;
      scope: "space" | "project" | "thread";
      projectId?: string;
      threadId?: string;
      text: string;
      checks: string;
      by: string;
      state: "new" | "ok" | "broken" | "unreadable";
      createdAt: number;
    }>;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "projectId": "prj_a1b2c3",
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "rules": [
      {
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
    ]
  }
}
```
