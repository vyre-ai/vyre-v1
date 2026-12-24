# mounts.database_list

List the connected databases the caller can see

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
| HTTP | POST /v1/mounts/database_list |
| MCP tool | mounts_database_list (files) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = Record<string, unknown>;
```

## Output

```ts
type Out = {
  databases: Array<{
      databaseId: string;
      folderId: string;
      name: string;
    }>;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input

## Example

```json
{
  "name": "example",
  "input": {},
  "output": {
    "databases": [
      {
        "databaseId": "example",
        "folderId": "fld_a1b2c3",
        "name": "example"
      }
    ]
  }
}
```
