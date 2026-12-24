# vault.connect_card.submit

Try the key, connect the service and keep the key; nothing is kept unless the key works. The values are in this call only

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
| HTTP | POST /v1/vault/connect_card/submit |
| MCP tool | none |
| CLI | none |
| Emits | vault.request_fulfilled |

## Input

```ts
type In = {
  requestId: string;
  fields?: Array<{
      key: string;
      value: string;
    }>;
  useSaved?: boolean;
  folderId?: string;
  audience?: "asker" | "anyone";
  choice?: string;
  hosts: Array<string>;
  revision?: string;
};
```

## Output

```ts
type Out = {
  result: "connected" | "wrong" | "offline";
  card: {
    requestId: string;
    state: "ask" | "have" | "admin" | "asked" | "connected" | "wrong" | "offline" | "later" | "gone";
    service: {
      key: string;
      revision: string;
      title: string;
      site?: string;
    };
    fields: Array<{
        name: string;
        label: string;
        optional: boolean;
      }>;
    choice?: {
      name: string;
      label: string;
      options: Array<{
          value: string;
          label: string;
          connector: string;
          hosts: Array<string>;
          revision: string;
        }>;
    };
    problem?: "permission";
    agentId?: string;
    mayFill: boolean;
    admin?: {
      id: string;
      askedAt?: number;
    };
    have?: {
      itemId: string;
      name: string;
      keptIn: string;
    };
    keptIn?: string;
    tested?: string;
    notice?: string;
    checks: boolean;
    untested?: boolean;
    checksWith?: string;
    addedBy?: string;
    connectedBy?: string;
    connectionId?: string;
    usedBy: Array<{
        kind: "person" | "agent" | "actor" | "service";
        id: string;
      }>;
  };
};
```

## Errors

- internal.not_implemented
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
    "audience": "asker",
    "choice": "example",
    "fields": [
      {
        "key": "api_key",
        "value": "example"
      }
    ],
    "folderId": "vfd_a1b2c3",
    "hosts": [
      "example"
    ],
    "requestId": "vrq_a1b2c3",
    "revision": "example",
    "useSaved": true
  },
  "output": {
    "card": {
      "addedBy": "example",
      "admin": {
        "askedAt": 1760000000000,
        "id": "usr_a1b2c3"
      },
      "agentId": "agt_a1b2c3",
      "checks": true,
      "checksWith": "example",
      "choice": {
        "label": "example",
        "name": "example",
        "options": [
          {
            "connector": "hubspot",
            "hosts": [
              "example"
            ],
            "label": "example",
            "revision": "example",
            "value": "example"
          }
        ]
      },
      "connectedBy": "usr_a1b2c3",
      "connectionId": "con_a1b2c3",
      "fields": [
        {
          "label": "example",
          "name": "example",
          "optional": true
        }
      ],
      "have": {
        "itemId": "vit_a1b2c3",
        "keptIn": "example",
        "name": "example"
      },
      "keptIn": "example",
      "mayFill": true,
      "notice": "example",
      "problem": "permission",
      "requestId": "vrq_a1b2c3",
      "service": {
        "key": "hubspot",
        "revision": "example",
        "site": "example",
        "title": "example"
      },
      "state": "ask",
      "tested": "example",
      "untested": true,
      "usedBy": [
        {
          "id": "usr_a1b2c3",
          "kind": "person"
        }
      ]
    },
    "result": "connected"
  }
}
```
