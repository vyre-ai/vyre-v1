# access.shares_of

Who has access to a resource, through what (direct, group, role, folder), with conditions and expiry; for a record type or a record also who it is open to and who may export

| | |
|---|---|
| Module | access |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | view |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/access/shares_of |
| MCP tool | access_shares_of (meta) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  resource: {
    type: "space" | "record_type" | "record" | "project" | "folder" | "file" | "channel" | "thread" | "inbox" | "mailbox" | "vault_folder" | "vault_item" | "automation_group" | "automation" | "agent" | "connector" | "connection" | "site" | "form" | "kit" | "terminal" | "computer" | "task" | "run" | "number" | "domain" | "calendar" | "skill";
    id: string;
  };
};
```

## Output

```ts
type Out = {
  shares: Array<{
      grant: {
        id: string;
        subject: {
          kind: "person" | "agent" | "actor" | "service" | "group" | "role" | "link";
          id: string;
        };
        resource: {
          type: "space" | "record_type" | "record" | "project" | "folder" | "file" | "channel" | "thread" | "inbox" | "mailbox" | "vault_folder" | "vault_item" | "automation_group" | "automation" | "agent" | "connector" | "connection" | "site" | "form" | "kit" | "terminal" | "computer" | "task" | "run" | "number" | "domain" | "calendar" | "skill";
          id: string;
        };
        level: "view" | "use" | "edit" | "manage";
        conditions: {
          rowFilter?: unknown;
          hiddenFields?: Array<string>;
          labelCeiling?: "public" | "internal" | "confidential" | "restricted";
          window?: {
            from: number;
            to: number;
          };
          expiresAt?: number;
          export?: boolean;
          reshare?: boolean;
          narrower?: {
            only: Array<string>;
          };
        };
        by: string;
        source?: string;
        createdAt: number;
      };
      through: "direct" | "group" | "role" | "folder" | "owner";
    }>;
  mine?: "view" | "use" | "edit" | "manage";
  agentsCanCall?: boolean;
  othersWrite?: boolean;
  audience?: "space" | "added" | "me";
  exporters?: "admins" | "viewers" | "chosen";
  inherits?: string;
  outside?: boolean;
  can?: {
    manage: boolean;
    edit?: boolean;
    share: boolean;
    export: boolean;
  };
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
  "input": {
    "resource": {
      "id": "rec_a1b2c3",
      "type": "space"
    }
  },
  "output": {
    "agentsCanCall": true,
    "audience": "space",
    "can": {
      "edit": true,
      "export": true,
      "manage": true,
      "share": true
    },
    "exporters": "admins",
    "inherits": "example",
    "mine": "view",
    "othersWrite": true,
    "outside": true,
    "shares": [
      {
        "grant": {
          "by": "example",
          "conditions": {
            "expiresAt": 1760000000000,
            "export": true,
            "hiddenFields": [
              "example"
            ],
            "labelCeiling": "public",
            "narrower": {
              "only": [
                "usr_a1b2c3"
              ]
            },
            "reshare": true,
            "rowFilter": {},
            "window": {
              "from": 1760000000000,
              "to": 1760000000000
            }
          },
          "createdAt": 1760000000000,
          "id": "gnt_a1b2c3",
          "level": "view",
          "resource": {
            "id": "rec_a1b2c3",
            "type": "space"
          },
          "source": "example",
          "subject": {
            "id": "usr_a1b2c3",
            "kind": "person"
          }
        },
        "through": "direct"
      }
    ]
  }
}
```
