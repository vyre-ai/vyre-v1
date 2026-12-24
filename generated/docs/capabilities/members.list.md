# members.list

The people I can see in this Space (name, title, roles): a member sees the Space's people, a guest only themselves and who shares a channel with them

| | |
|---|---|
| Module | members |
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
| HTTP | POST /v1/members/list |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  q?: string;
  status?: "invited" | "active" | "suspended";
  cursor?: string;
  limit?: number;
};
```

## Output

```ts
type Out = {
  people: Array<{
      id: string;
      name: string;
      title?: string;
      status: "invited" | "active" | "suspended";
      roles: Array<string>;
    }>;
  next?: string;
  total?: number;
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
  "input": {
    "cursor": "example",
    "limit": 1,
    "q": "example",
    "status": "invited"
  },
  "output": {
    "next": "example",
    "people": [
      {
        "id": "usr_a1b2c3",
        "name": "example",
        "roles": [
          "rol_a1b2c3"
        ],
        "status": "invited",
        "title": "example"
      }
    ],
    "total": 1
  }
}
```
