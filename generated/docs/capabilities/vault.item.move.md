# vault.item.move

Move an item to another folder; crossing Mine and Shared re-encrypts it

| | |
|---|---|
| Module | vault |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | manage |
| Risk | medium |
| Resource | vault_item (/itemId) |
| Gate | authority (keys) when gate.by_actor(input) |
| Idempotency | natural |
| Offline | online |
| Audit | sensitive |
| Team Space only | no |
| HTTP | POST /v1/vault/item/move |
| MCP tool | vault_item_move (vault) |
| CLI | none |
| Emits | vault.item_moved, item.moved, grant.revoked, access.changed, folder.shared |

## Input

```ts
type In = {
  itemId: string;
  folderId: string;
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
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "folderId": "vfd_a1b2c3",
    "itemId": "vit_a1b2c3"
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
