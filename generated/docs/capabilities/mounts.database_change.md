# mounts.database_change

Change one database row, named by its whole key

| | |
|---|---|
| Module | mounts |
| Version | 1 (since 1.0.0) |
| Effects | outward |
| Permission | grant only |
| Grant level | use |
| Risk | high |
| Resource | space |
| Gate | post |
| Idempotency | key |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/mounts/database_change |
| MCP tool | mounts_database_change (files, deferred) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  databaseId: string;
  table: string;
  key: unknown;
  set: unknown;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  changed: number;
};
```

## Errors

- internal.unavailable
- internal.unexpected
- permission.above_clearance
- permission.no_grant
- provider.network
- provider.unavailable
- validation.bad_input
- validation.not_found
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "databaseId": "example",
    "idempotencyKey": "idem_1",
    "key": {},
    "set": {},
    "table": "example"
  },
  "output": {
    "changed": 1
  }
}
```
