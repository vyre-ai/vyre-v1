# automations.create

Create an Automation; it starts Personal

| | |
|---|---|
| Module | automations |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | automations.personal |
| Grant level | edit |
| Risk | medium |
| Resource | automation (create under /folderId) |
| Gate | none |
| Idempotency | key |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/automations/create |
| MCP tool | automations_create (automations) |
| CLI | vyre automations create |
| Emits | automation.created |

## Input

```ts
type In = {
  name: string;
  description?: string;
  definition?: {
    triggers: Array<{
        key: string;
        config?: Record<string, unknown>;
        filter?: unknown;
      }>;
    nodes: Array<{
        id: string;
        key: string;
        title?: string;
        input: Record<string, unknown>;
        next?: Array<string>;
        branches?: Array<{
            label: string;
            to: string;
            when?: string;
          }>;
        onError?: {
          mode: "fail" | "continue" | "retry" | "route" | "skip" | "substitute";
          max?: number;
          route?: string;
          codes?: Array<string>;
          output?: unknown;
        };
        ai?: {
          agentId?: string;
          keyId?: string;
          backupKeyId?: string;
          assigned?: {
            kind: "person" | "agent" | "group" | "role" | "automation";
            id: string;
          };
          reviewer?: {
            kind: "person" | "agent" | "group" | "role" | "automation";
            id: string;
          };
          approver?: {
            kind: "person" | "agent" | "group" | "role" | "automation";
            id: string;
          };
          timeoutMinutes?: number;
          nudgeMinutes?: number;
          escalateTo?: {
            kind: "person" | "agent" | "group" | "role" | "automation";
            id: string;
          };
          mode?: "answer" | "task";
          doneMeans?: Array<string>;
          skills?: Array<string>;
        };
        askBeforeSending?: boolean;
      }>;
    start?: Array<string>;
    allowSelfTrigger?: boolean;
    ai?: {
      keyId?: string;
      backupKeyId?: string;
    };
  };
  groupId?: string;
  folderId?: string;
  copyOf?: string;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  automation: {
    id: string;
    name: string;
    description?: string;
    kind: "personal" | "space";
    groupId?: string;
    ownerId: string;
    status: "on" | "off" | "draft" | "paused";
    pausedReason?: string;
    version: number;
    definition: {
      triggers: Array<{
          key: string;
          config?: Record<string, unknown>;
          filter?: unknown;
        }>;
      nodes: Array<{
          id: string;
          key: string;
          title?: string;
          input: Record<string, unknown>;
          next?: Array<string>;
          branches?: Array<{
              label: string;
              to: string;
              when?: string;
            }>;
          onError?: {
            mode: "fail" | "continue" | "retry" | "route" | "skip" | "substitute";
            max?: number;
            route?: string;
            codes?: Array<string>;
            output?: unknown;
          };
          ai?: {
            agentId?: string;
            keyId?: string;
            backupKeyId?: string;
            assigned?: {
              kind: "person" | "agent" | "group" | "role" | "automation";
              id: string;
            };
            reviewer?: {
              kind: "person" | "agent" | "group" | "role" | "automation";
              id: string;
            };
            approver?: {
              kind: "person" | "agent" | "group" | "role" | "automation";
              id: string;
            };
            timeoutMinutes?: number;
            nudgeMinutes?: number;
            escalateTo?: {
              kind: "person" | "agent" | "group" | "role" | "automation";
              id: string;
            };
            mode?: "answer" | "task";
            doneMeans?: Array<string>;
            skills?: Array<string>;
          };
          askBeforeSending?: boolean;
        }>;
      start?: Array<string>;
      allowSelfTrigger?: boolean;
      ai?: {
        keyId?: string;
        backupKeyId?: string;
      };
    };
    followers: Array<string>;
    alerts: {
      who: Array<{
          kind: "person" | "agent" | "actor" | "service" | "group" | "role" | "link";
          id: string;
        }>;
      when: {
        mode: "every" | "after_n";
        n?: number;
      };
      where: {
        needsYou: boolean;
        dm: boolean;
        channelId?: string;
      };
      escalation: Array<{
          to: {
            kind: "person" | "agent" | "actor" | "service" | "group" | "role" | "link";
            id: string;
          };
          afterHours: number;
        }>;
    };
    createdBy?: string;
    createdAt: number;
    updatedAt: number;
    runsAs?: string;
  };
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input

## Example

```json
{
  "name": "example",
  "input": {
    "copyOf": "example",
    "definition": {
      "ai": {
        "backupKeyId": "example",
        "keyId": "example"
      },
      "allowSelfTrigger": true,
      "nodes": [
        {
          "ai": {
            "agentId": "agt_a1b2c3",
            "approver": {
              "id": "usr_a1b2c3",
              "kind": "person"
            },
            "assigned": {
              "id": "usr_a1b2c3",
              "kind": "person"
            },
            "backupKeyId": "example",
            "doneMeans": [
              "example"
            ],
            "escalateTo": {
              "id": "usr_a1b2c3",
              "kind": "person"
            },
            "keyId": "example",
            "mode": "answer",
            "nudgeMinutes": 1,
            "reviewer": {
              "id": "usr_a1b2c3",
              "kind": "person"
            },
            "skills": [
              "example"
            ],
            "timeoutMinutes": 1
          },
          "askBeforeSending": true,
          "branches": [
            {
              "label": "example",
              "to": "example",
              "when": "example"
            }
          ],
          "id": "step_1",
          "input": {},
          "key": "records.update",
          "next": [
            "example"
          ],
          "onError": {
            "codes": [
              "example"
            ],
            "max": 1,
            "mode": "fail",
            "output": {},
            "route": "example"
          },
          "title": "example"
        }
      ],
      "start": [
        "example"
      ],
      "triggers": [
        {
          "config": {},
          "filter": {},
          "key": "record_change"
        }
      ]
    },
    "description": "example",
    "folderId": "fld_a1b2c3",
    "groupId": "agr_a1b2c3",
    "idempotencyKey": "idem_1",
    "name": "example"
  },
  "output": {
    "automation": {
      "alerts": {
        "escalation": [
          {
            "afterHours": 1,
            "to": {
              "id": "usr_a1b2c3",
              "kind": "person"
            }
          }
        ],
        "when": {
          "mode": "every",
          "n": 2
        },
        "where": {
          "channelId": "chn_a1b2c3",
          "dm": true,
          "needsYou": true
        },
        "who": [
          {
            "id": "usr_a1b2c3",
            "kind": "person"
          }
        ]
      },
      "createdAt": 1760000000000,
      "createdBy": "example",
      "definition": {
        "ai": {
          "backupKeyId": "example",
          "keyId": "example"
        },
        "allowSelfTrigger": true,
        "nodes": [
          {
            "ai": {
              "agentId": "agt_a1b2c3",
              "approver": {
                "id": "usr_a1b2c3",
                "kind": "person"
              },
              "assigned": {
                "id": "usr_a1b2c3",
                "kind": "person"
              },
              "backupKeyId": "example",
              "doneMeans": [
                "example"
              ],
              "escalateTo": {
                "id": "usr_a1b2c3",
                "kind": "person"
              },
              "keyId": "example",
              "mode": "answer",
              "nudgeMinutes": 1,
              "reviewer": {
                "id": "usr_a1b2c3",
                "kind": "person"
              },
              "skills": [
                "example"
              ],
              "timeoutMinutes": 1
            },
            "askBeforeSending": true,
            "branches": [
              {
                "label": "example",
                "to": "example",
                "when": "example"
              }
            ],
            "id": "step_1",
            "input": {},
            "key": "records.update",
            "next": [
              "example"
            ],
            "onError": {
              "codes": [
                "example"
              ],
              "max": 1,
              "mode": "fail",
              "output": {},
              "route": "example"
            },
            "title": "example"
          }
        ],
        "start": [
          "example"
        ],
        "triggers": [
          {
            "config": {},
            "filter": {},
            "key": "record_change"
          }
        ]
      },
      "description": "example",
      "followers": [
        "example"
      ],
      "groupId": "agr_a1b2c3",
      "id": "aut_a1b2c3",
      "kind": "personal",
      "name": "example",
      "ownerId": "example",
      "pausedReason": "example",
      "runsAs": "usr_a1b2c3",
      "status": "on",
      "updatedAt": 1760000000000,
      "version": 1
    }
  }
}
```
