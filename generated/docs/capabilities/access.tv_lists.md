# access.tv_lists

A person's press gives a TV view of the lists its slides are counted from, inside that person's own access, and takes back the rest

| | |
|---|---|
| Module | access |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | view |
| Risk | medium |
| Resource | space |
| Gate | authority (access) when gate.by_actor(input) |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/access/tv_lists |
| MCP tool | none |
| CLI | none |
| Emits | grant.created, grant.revoked, access.changed |

## Input

```ts
type In = {
  screenId: string;
  lists: Array<string>;
};
```

## Output

```ts
type Out = {
  granted: Array<{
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
    }>;
  revoked: number;
  refused: Array<{
      type: "space" | "record_type" | "record" | "project" | "folder" | "file" | "channel" | "thread" | "inbox" | "mailbox" | "vault_folder" | "vault_item" | "automation_group" | "automation" | "agent" | "connector" | "connection" | "site" | "form" | "kit" | "terminal" | "computer" | "task" | "run" | "number" | "domain" | "calendar" | "skill";
      id: string;
    }>;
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
    "lists": [
      "example"
    ],
    "screenId": "example"
  },
  "output": {
    "granted": [
      {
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
      }
    ],
    "refused": [
      {
        "id": "rec_a1b2c3",
        "type": "space"
      }
    ],
    "revoked": 1
  }
}
```
