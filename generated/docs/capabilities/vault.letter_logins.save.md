# vault.letter_logins.save

Save the logins written in a letter into the person's own Vault, each for its own site. Call it when they ask to save them; never copy a password yourself. What is not plain comes back as unclear, with a number: work out its site and user name from the letter and call again with login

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
| Emits | none |

## Input

```ts
type In = {
  messageId: string;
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
    "login": {
      "n": 1,
      "site": "crm.example.com",
      "user": "dana@example.com"
    },
    "messageId": "eml_a1b2c3"
  },
  "output": {
    "already": [
      {
        "site": "example",
        "user": "example"
      }
    ],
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
