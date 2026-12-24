# spaces.mine

The Spaces I am in, for the switcher: this Space, marked active (a Space knows only itself; the app adds the others it has signed in to)

| | |
|---|---|
| Module | spaces |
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
| HTTP | POST /v1/spaces/mine |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = Record<string, unknown>;
```

## Output

```ts
type Out = {
  spaces: Array<{
      id: string;
      name: string;
      kind: "personal" | "team";
      active: boolean;
      address?: string;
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
    "spaces": [
      {
        "active": true,
        "address": "example",
        "id": "spc_a1b2c3",
        "kind": "personal",
        "name": "example"
      }
    ]
  }
}
```
