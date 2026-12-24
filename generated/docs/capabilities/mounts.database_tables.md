# mounts.database_tables

List the tables inside a connected database

| | |
|---|---|
| Module | mounts |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | view |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/mounts/database_tables |
| MCP tool | mounts_database_tables (files) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  databaseId: string;
};
```

## Output

```ts
type Out = {
  name: string;
  tables: Array<{
      id: string;
      schema: string;
      name: string;
    }>;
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

## Example

```json
{
  "name": "example",
  "input": {
    "databaseId": "example"
  },
  "output": {
    "name": "example",
    "tables": [
      {
        "id": "example",
        "name": "example",
        "schema": "example"
      }
    ]
  }
}
```
