# vault.item.rotate_field

A connection's own housekeeping: put the new value an app handed back (a rotated refresh token) into one existing secret field of an item the connection holds. Needs use, not edit

| | |
|---|---|
| Module | vault |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | use |
| Risk | medium |
| Resource | vault_item (/itemId) |
| Gate | authority (keys) when gate.by_actor(input) |
| Idempotency | natural |
| Offline | online |
| Audit | sensitive |
| Team Space only | no |
| HTTP | POST /v1/vault/item/rotate_field |
| MCP tool | none |
| CLI | none |
| Emits | vault.item_updated |

## Input

```ts
type In = {
  itemId: string;
  key: string;
  value: string;
};
```

## Output

```ts
type Out = {
  item: {
    id: string;
    name: string;
    kind: "login" | "api_key" | "env" | "card" | "note" | "totp" | "ssh_key" | "ai_subscription" | "other";
    folderId: string;
    owner: string;
    scope: "mine" | "shared";
    fieldKeys: Array<string>;
    handle: string;
    spaceOnly: boolean;
    injectIntoDeployments: boolean;
    allowedHosts?: Array<string>;
    allowedPaths?: Array<string>;
    allowedMethods?: Array<string>;
    allowedPlaces?: Array<string>;
    onlyFor?: string;
    rotateEveryDays?: number;
    lastRotatedAt?: number;
    lastUsedAt?: number | null;
    yourLevel: "view" | "use" | "edit" | "manage";
    label: number;
    createdAt: number;
    updatedAt: number;
  };
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "itemId": "vit_a1b2c3",
    "key": "api_key",
    "value": "example"
  },
  "output": {
    "item": {
      "allowedHosts": [
        "example"
      ],
      "allowedMethods": [
        "example"
      ],
      "allowedPaths": [
        "example"
      ],
      "allowedPlaces": [
        "example"
      ],
      "createdAt": 1760000000000,
      "fieldKeys": [
        "api_key"
      ],
      "folderId": "vfd_a1b2c3",
      "handle": "#Dana_Lawmatics",
      "id": "vit_a1b2c3",
      "injectIntoDeployments": true,
      "kind": "login",
      "label": 1,
      "lastRotatedAt": 1760000000000,
      "lastUsedAt": 1760000000000,
      "name": "example",
      "onlyFor": "example",
      "owner": "usr_a1b2c3",
      "rotateEveryDays": 1,
      "scope": "mine",
      "spaceOnly": true,
      "updatedAt": 1760000000000,
      "yourLevel": "view"
    }
  }
}
```
