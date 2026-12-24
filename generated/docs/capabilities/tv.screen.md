# tv.screen

Host only: whether the TV with this key is waiting, on or off

| | |
|---|---|
| Module | tv |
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
| HTTP | POST /v1/tv/screen |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  secret: string;
};
```

## Output

```ts
type Out = {
  state: "waiting" | "on" | "off";
  by?: string;
  as?: string;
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
    "secret": "example"
  },
  "output": {
    "as": "example",
    "by": "example",
    "state": "waiting"
  }
}
```
