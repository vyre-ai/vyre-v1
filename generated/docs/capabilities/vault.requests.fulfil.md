# vault.requests.fulfil

Supply the key: attach an existing item, or save new fields as an item in the requested folder; say who may use it through the agent that asked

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
| HTTP | POST /v1/vault/requests/fulfil |
| MCP tool | vault_requests_fulfil (vault) |
| CLI | none |
| Emits | vault.request_fulfilled |

## Input

```ts
type In = {
  requestId: string;
  itemId?: string;
  fields?: Array<{
      key: string;
      value: string;
    }>;
  folderId?: string;
  audience?: "asker" | "anyone";
};
```

## Output

```ts
type Out = {
  request: {
    id: string;
    name: string;
    fields: Array<string>;
    reason: string;
    requester: {
      kind: "person" | "agent" | "actor" | "service";
      id: string;
    };
    forRun?: string;
    folderId?: string;
    state: "waiting" | "fulfilled" | "declined" | "canceled";
    itemId?: string;
    note?: string;
    service?: string;
    taskId?: string;
    placeholder?: boolean;
    at: number;
    decidedAt?: number;
    askedYou?: boolean;
    loginHere?: boolean;
  };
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
    "audience": "asker",
    "fields": [
      {
        "key": "api_key",
        "value": "example"
      }
    ],
    "folderId": "vfd_a1b2c3",
    "itemId": "vit_a1b2c3",
    "requestId": "vrq_a1b2c3"
  },
  "output": {
    "request": {
      "askedYou": true,
      "at": 1760000000000,
      "decidedAt": 1760000000000,
      "fields": [
        "api_key"
      ],
      "folderId": "vfd_a1b2c3",
      "forRun": "run_a1b2c3",
      "id": "vrq_a1b2c3",
      "itemId": "vit_a1b2c3",
      "loginHere": true,
      "name": "Dana_Lawmatics",
      "note": "example",
      "placeholder": true,
      "reason": "example",
      "requester": {
        "id": "usr_a1b2c3",
        "kind": "person"
      },
      "service": "hubspot",
      "state": "waiting",
      "taskId": "tsk_a1b2c3"
    }
  }
}
```
