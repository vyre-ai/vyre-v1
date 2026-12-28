# providers.space_key.rename

An owner or admin renames the Space AI key account; the key itself stays

| | |
|---|---|
| Module | vault |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | policy.manage |
| Grant level | edit |
| Risk | medium |
| Resource | space |
| Gate | authority (keys) when gate.by_actor(input) |
| Idempotency | none |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/providers/space_key/rename |
| MCP tool | none |
| CLI | none |
| Emits | vault.item_updated |

## Input

```ts
type In = {
  name: string;
};
```

## Output

```ts
type Out = {
  set: boolean;
  providerKey?: string;
  name?: string;
  providerId?: string;
  models: Array<string>;
  state?: "ok" | "failing";
  setBy?: string;
  setAt?: number;
  checkedAt?: number;
  mayManage: boolean;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input

## Example

```json
{
  "name": "example",
  "input": {
    "name": "Anthropic for everyone"
  },
  "output": {
    "checkedAt": 1760000000000,
    "mayManage": true,
    "models": [
      "glm-5.3"
    ],
    "name": "OpenCode Go",
    "providerId": "prv_a1b2c3",
    "providerKey": "opencode-go",
    "set": true,
    "setAt": 1760000000000,
    "setBy": "usr_a1b2c3",
    "state": "ok"
  }
}
```
