# sync_types.create

Bind a record type (new or existing) to a remote object with field directions, match rule and conflict rule

| | |
|---|---|
| Module | connectors |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | connectors.manage |
| Grant level | edit |
| Risk | medium |
| Resource | space |
| Gate | authority (data) when gate.by_actor(input) |
| Idempotency | key |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/sync_types/create |
| MCP tool | sync_types_create (engineer) |
| CLI | none |
| Emits | sync.type_bound, schema.changed |

## Input

```ts
type In = {
  type: string;
  account?: string;
  connectionId: string;
  remote: string;
  fields: Array<{
      key: string;
      remote: string;
      dir: "pull" | "push" | "both" | "off";
      transform?: string;
      relation?: string;
      inverse?: string;
      constant?: string;
      sealed?: boolean;
    }>;
  match: Array<string>;
  createAtSource?: boolean;
  deletes?: "off" | "soft" | "travel";
  conflict?: "newest" | "source" | "vyre" | "ask";
  polling?: {
    activeSec: number;
    idleSec: number;
    dormantSec: number;
    sweepSec?: number;
  };
  nightlyReconcile?: boolean;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  syncedType: {
    syncTypeId: string;
    type: string;
    account?: string;
    connector: string;
    connectionId: string;
    remote: string;
    state: "initial" | "syncing" | "paused" | "needs_review" | "error";
    fields: Array<{
        key: string;
        remote: string;
        dir: "pull" | "push" | "both" | "off";
        transform?: string;
        relation?: string;
        inverse?: string;
        constant?: string;
        sealed?: boolean;
      }>;
    match: Array<string>;
    createAtSource: boolean;
    deletes: "off" | "soft" | "travel";
    conflict: "newest" | "source" | "vyre" | "ask";
    polling: {
      activeSec: number;
      idleSec: number;
      dormantSec: number;
      sweepSec?: number;
    };
    nightlyReconcile: boolean;
    lastSyncAt?: number;
    pending: number;
    conflicts: number;
    schemaChanges: number;
    app?: {
      title: string;
      domain?: string;
    };
  };
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input
- validation.duplicate

## Example

```json
{
  "name": "example",
  "input": {
    "account": "example",
    "conflict": "newest",
    "connectionId": "con_a1b2c3",
    "createAtSource": true,
    "deletes": "off",
    "fields": [
      {
        "constant": "example",
        "dir": "pull",
        "inverse": "email",
        "key": "email",
        "relation": "contact",
        "remote": "example",
        "sealed": true,
        "transform": "example"
      }
    ],
    "idempotencyKey": "idem_1",
    "match": [
      "email"
    ],
    "nightlyReconcile": true,
    "polling": {
      "activeSec": 30,
      "dormantSec": 300,
      "idleSec": 60,
      "sweepSec": 86400
    },
    "remote": "contacts",
    "type": "contact"
  },
  "output": {
    "syncedType": {
      "account": "example",
      "app": {
        "domain": "example",
        "title": "example"
      },
      "conflict": "newest",
      "conflicts": 1,
      "connectionId": "con_a1b2c3",
      "connector": "hubspot",
      "createAtSource": true,
      "deletes": "off",
      "fields": [
        {
          "constant": "example",
          "dir": "pull",
          "inverse": "email",
          "key": "email",
          "relation": "contact",
          "remote": "example",
          "sealed": true,
          "transform": "example"
        }
      ],
      "lastSyncAt": 1760000000000,
      "match": [
        "email"
      ],
      "nightlyReconcile": true,
      "pending": 1,
      "polling": {
        "activeSec": 30,
        "dormantSec": 300,
        "idleSec": 60,
        "sweepSec": 86400
      },
      "remote": "example",
      "schemaChanges": 1,
      "state": "initial",
      "syncTypeId": "syt_a1b2c3",
      "type": "contact"
    }
  }
}
```
