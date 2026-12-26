# agents.fresh_start.run

Start this Space fresh: after a backup that was checked, every agent, chat and channel there is now is deleted for good. People, roles, sign-ins, files and records stay. Only the owner may do it

| | |
|---|---|
| Module | agents |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | manage |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/agents/fresh_start/run |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  space: string;
  confirm: boolean;
};
```

## Output

```ts
type Out = {
  started: boolean;
  backupId: string;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "confirm": true,
    "space": "example"
  },
  "output": {
    "backupId": "example",
    "started": true
  }
}
```
