# vault.letter_logins.save

Save the logins in a letter in the person's own Vault; never copy a password. Unclear ones come back numbered: call again with login

| | |
|---|---|
| Module | vault-requests |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | view |
| Risk | medium |
| Resource | space |
| Gate | authority (keys) when gate.by_actor(input) |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/vault/letter_logins/save |
| MCP tool | vault_letter_logins_save (vault) |
| CLI | none |
| Emits | vault.request_fulfilled |

## Input

```ts
type In = {
  messageId: string;
  app?: "google" | "microsoft";
  connectionId?: string;
  as?: string;
  form?: string;
  login?: {
    n: number;
    site: string;
    user: string;
  };
};
```

## Output

```ts
type Out = {
  saved: Array<{
      itemId: string;
      handle: string;
      site: string;
      user: string;
      fields: Array<string>;
    }>;
  already: Array<{
      site: string;
      user: string;
    }>;
  closedForm?: boolean;
  unclear: Array<{
      n: number;
      site?: string;
      user?: string;
      byHand?: boolean;
    }>;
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
    "app": "google",
    "as": "example",
    "connectionId": "con_a1b2c3",
    "form": "vrq_a1b2c3",
    "login": {
      "n": 1,
      "site": "crm.example.com",
      "user": "example"
    },
    "messageId": "example"
  },
  "output": {
    "already": [
      {
        "site": "example",
        "user": "example"
      }
    ],
    "closedForm": true,
    "saved": [
      {
        "fields": [
          "api_key"
        ],
        "handle": "#Dana_Lawmatics",
        "itemId": "vit_a1b2c3",
        "site": "example",
        "user": "example"
      }
    ],
    "unclear": [
      {
        "byHand": true,
        "n": 1,
        "site": "example",
        "user": "example"
      }
    ]
  }
}
```
