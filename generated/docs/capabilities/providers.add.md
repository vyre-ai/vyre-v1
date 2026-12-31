# providers.add

Connect a provider with a pasted API key (stored once, used by handle) or a local model address

| | |
|---|---|
| Module | vault |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | view |
| Risk | medium |
| Resource | space |
| Gate | authority (keys) when gate.by_actor(input) |
| Idempotency | key |
| Offline | online |
| Audit | sensitive |
| Team Space only | no |
| HTTP | POST /v1/providers/add |
| MCP tool | providers_add (vault) |
| CLI | none |
| Emits | provider.added, provider.updated, provider.removed, vault.item_created, vault.item_updated, vault.item_deleted, vault.folder_created |

## Input

```ts
type In = {
  providerKey: string;
  connection: "api_key" | "local_model";
  name?: string;
  apiKey?: string;
  address?: string;
  scope: "mine" | "shared";
  folderId?: string;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  provider: {
    id: string;
    providerKey: string;
    name: string;
    logo?: string;
    connection: "subscription" | "api_key" | "local_model";
    via: string;
    scope: "mine" | "shared";
    itemId: string;
    itemName?: string;
    handle?: string;
    agentsUsing: Array<string>;
    chatsUsing: Array<string> | null;
    usage: {
      tokens: number;
      costCents: number;
      periodStart: number;
    };
    engine: string;
    spaceMayUse: boolean;
    state: "ok" | "needs_sign_in" | "failing";
    keepsNothing?: boolean;
    address?: string;
    keyInAddress?: boolean;
    keyless?: boolean;
    spaceKey?: boolean;
    unopenable?: boolean;
    identity?: string;
    displayName?: string;
    aliases?: Array<string>;
    signInEndsAt?: number;
    olderOf?: string;
    uses?: {
      teamChats?: {
        who: "everyone" | Array<string>;
      };
      automations?: true;
      goals?: true;
      agentWork?: {
        which: "all" | Array<string>;
      };
    };
    usesSet?: boolean;
    capCents?: number;
    capped?: boolean;
    teamChatsForMe?: boolean;
    models?: Array<string>;
  };
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- provider.auth_failed
- provider.unavailable
- validation.bad_input
- validation.duplicate

## Example

```json
{
  "name": "example",
  "input": {
    "address": "https://example.com",
    "apiKey": "example",
    "connection": "api_key",
    "folderId": "vfd_a1b2c3",
    "idempotencyKey": "idem_1",
    "name": "example",
    "providerKey": "anthropic",
    "scope": "mine"
  },
  "output": {
    "provider": {
      "address": "example",
      "agentsUsing": [
        "agt_a1b2c3"
      ],
      "aliases": [
        "#Dana_Lawmatics"
      ],
      "capCents": 1,
      "capped": true,
      "chatsUsing": [
        "thr_a1b2c3"
      ],
      "connection": "subscription",
      "displayName": "Claude Code, dana@example.com",
      "engine": "claude-code",
      "handle": "#Dana_Lawmatics",
      "id": "prv_a1b2c3",
      "identity": "dana@example.com",
      "itemId": "vit_a1b2c3",
      "itemName": "Dana Claude Max",
      "keepsNothing": true,
      "keyInAddress": true,
      "keyless": true,
      "logo": "example",
      "models": [
        "example"
      ],
      "name": "example",
      "olderOf": "prv_a1b2c3",
      "providerKey": "anthropic",
      "scope": "mine",
      "signInEndsAt": 1,
      "spaceKey": true,
      "spaceMayUse": true,
      "state": "ok",
      "teamChatsForMe": true,
      "unopenable": true,
      "usage": {
        "costCents": 1,
        "periodStart": 1760000000000,
        "tokens": 1
      },
      "uses": {
        "agentWork": {
          "which": "all"
        },
        "automations": true,
        "goals": true,
        "teamChats": {
          "who": "everyone"
        }
      },
      "usesSet": true,
      "via": "Subscription, yours"
    }
  }
}
```
