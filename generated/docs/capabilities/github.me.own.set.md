# github.me.own.set

Let git in my chats use the GitHub sign-in my own computer already has, for the account I saw; without a login: stop using it

| | |
|---|---|
| Module | github |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | use |
| Risk | medium |
| Resource | space |
| Gate | authority (keys) when gate.by_actor(input) |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/github/me/own/set |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  login?: string;
};
```

## Output

```ts
type Out = {
  on: boolean;
  login?: string;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "login": "example"
  },
  "output": {
    "login": "example",
    "on": true
  }
}
```
