# mounts.database_rows

Read a page of a database table (outside text)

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
| HTTP | POST /v1/mounts/database_rows |
| MCP tool | mounts_database_rows (files) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  databaseId: string;
  table: string;
  offset?: number;
};
```

## Output

```ts
type Out = {
  columns: Array<{
      name: string;
      type: string;
      key: boolean;
    }>;
  rows: Array<Array<unknown>>;
  more: boolean;
  canChange: boolean;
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
    "databaseId": "example",
    "offset": 1,
    "table": "example"
  },
  "output": {
    "canChange": true,
    "columns": [
      {
        "key": true,
        "name": "example",
        "type": "example"
      }
    ],
    "more": true,
    "rows": [
      [
        {}
      ]
    ]
  }
}
```
