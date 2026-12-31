# github.me.own.get

Can the GitHub sign-in my own computer already has be used here, and did I say yes to it? With look: whose account it is, read now

| | |
|---|---|
| Module | github |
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
| HTTP | POST /v1/github/me/own/get |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  look?: boolean;
};
```

## Output

```ts
type Out = {
  available: boolean;
  on: boolean;
  login?: string;
  found?: string;
  why?: "other" | "none" | "unread" | "changed";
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
    "look": true
  },
  "output": {
    "available": true,
    "found": "example",
    "login": "example",
    "on": true,
    "why": "other"
  }
}
```
