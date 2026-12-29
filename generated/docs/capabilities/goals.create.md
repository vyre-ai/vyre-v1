# goals.create

Give an agent a goal with a finish line: it plans the work as tasks, works across days, posts progress, asks for approvals and says when it is stuck. Drafted by an agent, it waits for its owner to press Start

| | |
|---|---|
| Module | goals |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | member |
| Risk | medium |
| Resource | space |
| Gate | authority (money) when goals.sets_budget(input) |
| Idempotency | key |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/goals/create |
| MCP tool | goals_create (tasks) |
| CLI | vyre goals create |
| Emits | goal.created, goal.started, goal.updated, goal.status_changed, goal.progress, goal.woken, goal.resumed, goal.reported, goal.step_done, goal.budget_warned, goal.ended, goal.extended |

## Input

```ts
type In = {
  title: string;
  outcome?: string;
  finish: {
    kind: "number" | "checklist" | "owner";
    line: string;
    target?: number;
    direction?: "up" | "down";
    unit?: string;
    source?: {
      kind: "records" | "connection" | "mcp" | "automation" | "watch" | "manual" | "number";
      label?: string;
      number?: string;
      type?: string;
      filter?: unknown;
      connector?: string;
      connectionId?: string;
      action?: string;
      input?: unknown;
      server?: string;
      tool?: string;
      automationId?: string;
      watchId?: string;
      path?: string;
    };
    items?: Array<{
        id: string;
        text: string;
        taskId?: string;
        done?: boolean;
      }>;
  };
  deadline: number;
  owner?: string;
  leadAgentId: string;
  helpers?: Array<{
      kind: "person" | "agent" | "group" | "role";
      id: string;
    }>;
  projectId?: string;
  recordIds?: Array<string>;
  budget?: {
    spendMicros?: number;
    turns?: number;
  };
  rhythm?: {
    every: "day" | "hours" | "week";
    at?: string;
    hours?: number;
    day?: number;
  };
  quiet?: {
    from: string;
    to: string;
  } | null;
  zone?: string;
  permissions?: Array<{
      act: "send" | "post" | "push_protected" | "site_promote" | "signature_send";
      target: string;
      label: string;
      granted?: boolean;
    }>;
  plan?: Array<{
      key: string;
      title: string;
      why: string;
      impact?: string;
      brief?: string;
      doneMeans?: Array<string>;
      assigned: {
        kind: "person" | "agent" | "group" | "role";
        id: string;
      };
      reviewer?: {
        kind: "person" | "agent" | "group" | "role";
        id: string;
      };
      approver?: {
        kind: "person" | "agent" | "group" | "role";
        id: string;
      };
      dependsOn?: Array<string>;
      due?: number;
    }>;
  stuckAfter?: number;
  sourceThreadId?: string;
  start?: boolean;
  startedAt?: number;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  goal: {
    id: string;
    title: string;
    outcome?: string;
    finish: {
      kind: "number" | "checklist" | "owner";
      line: string;
      target?: number;
      direction?: "up" | "down";
      unit?: string;
      source?: {
        kind: "records" | "connection" | "mcp" | "automation" | "watch" | "manual" | "number";
        label?: string;
        number?: string;
        type?: string;
        filter?: unknown;
        connector?: string;
        connectionId?: string;
        action?: string;
        input?: unknown;
        server?: string;
        tool?: string;
        automationId?: string;
        watchId?: string;
        path?: string;
      };
      items?: Array<{
          id: string;
          text: string;
          taskId?: string;
          done?: boolean;
        }>;
    };
    deadline: number;
    owner: string;
    leadAgentId: string;
    helpers: Array<{
        kind: "person" | "agent" | "group" | "role";
        id: string;
      }>;
    projectId?: string;
    recordIds: Array<string>;
    budget: {
      spendMicros?: number;
      turns?: number;
    };
    rhythm: {
      every: "day" | "hours" | "week";
      at?: string;
      hours?: number;
      day?: number;
    };
    zone: string;
    quiet: {
      from: string;
      to: string;
    } | null;
    permissions: Array<{
        act: "send" | "post" | "push_protected" | "site_promote" | "signature_send";
        target: string;
        label: string;
        granted?: boolean;
      }>;
    status: "draft" | "planning" | "active" | "waiting" | "stuck" | "paused" | "done" | "missed" | "stopped";
    statusReason?: string;
    pausedBy?: string;
    pausedAt?: number;
    mayControl?: boolean;
    mayCount?: boolean;
    threadId?: string;
    rootTaskId?: string;
    folderId?: string;
    progress: {
      value?: number;
      target?: number;
      start?: number;
      percent?: number;
      readAt?: number;
      error?: string;
      itemsDone?: number;
      items?: number;
      tasksDone: number;
      tasks: number;
    };
    nextCheckinAt?: number;
    lastCheckinAt?: number;
    blocked?: {
      cause: "person" | "limit" | "transient" | "other";
      what: string;
      fix: string;
      short: string;
      since: number;
      until?: number;
      missed: number;
      code: string;
    };
    checkins: number;
    spentMicros: number;
    turns: number;
    stuckAfter: number;
    endedAt?: number;
    ended?: "done" | "missed" | "stopped";
    summary?: string;
    retro?: {
      summary: string;
      worked: Array<string>;
      didNot: Array<string>;
      playbook?: string;
    };
    createdBy: string;
    createdAt: number;
    updatedAt: number;
  };
  overlaps: Array<{
      goalId: string;
      title: string;
      recordId: string;
    }>;
  seated: Array<{
      kind: "person" | "agent";
      id: string;
      inChat: boolean;
      error?: string;
    }>;
  plan: {
    drafted: number;
    attached: number;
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
    "budget": {
      "spendMicros": 1,
      "turns": 1
    },
    "deadline": 1760000000000,
    "finish": {
      "direction": "up",
      "items": [
        {
          "done": true,
          "id": "example",
          "taskId": "tsk_a1b2c3",
          "text": "example"
        }
      ],
      "kind": "number",
      "line": "Luma registrations for Lab 8 reach 300 by Friday",
      "source": {
        "action": "example",
        "automationId": "aut_a1b2c3",
        "connectionId": "con_a1b2c3",
        "connector": "hubspot",
        "filter": {},
        "input": {},
        "kind": "records",
        "label": "Luma, Lab 8 registrations",
        "number": "booked call",
        "path": "meta.total",
        "server": "example",
        "tool": "example",
        "type": "contact",
        "watchId": "wch_a1b2c3"
      },
      "target": 1,
      "unit": "registrations"
    },
    "helpers": [
      {
        "id": "agt_a1b2c3",
        "kind": "person"
      }
    ],
    "idempotencyKey": "idem_1",
    "leadAgentId": "agt_a1b2c3",
    "outcome": "example",
    "owner": "usr_a1b2c3",
    "permissions": [
      {
        "act": "send",
        "granted": true,
        "label": "Send email from the Lab template",
        "target": "mail.send"
      }
    ],
    "plan": [
      {
        "approver": {
          "id": "agt_a1b2c3",
          "kind": "person"
        },
        "assigned": {
          "id": "agt_a1b2c3",
          "kind": "person"
        },
        "brief": "example",
        "dependsOn": [
          "example"
        ],
        "doneMeans": [
          "example"
        ],
        "due": 1760000000000,
        "impact": "+40 to +60 registrations",
        "key": "reminder",
        "reviewer": {
          "id": "agt_a1b2c3",
          "kind": "person"
        },
        "title": "example",
        "why": "Lab 7 attendees registered at 31% after one reminder last time"
      }
    ],
    "projectId": "prj_a1b2c3",
    "quiet": {
      "from": "22:00",
      "to": "08:00"
    },
    "recordIds": [
      "rec_a1b2c3"
    ],
    "rhythm": {
      "at": "09:00",
      "day": 1,
      "every": "day",
      "hours": 1
    },
    "sourceThreadId": "thr_a1b2c3",
    "start": true,
    "startedAt": 1760000000000,
    "stuckAfter": 1,
    "title": "example",
    "zone": "example"
  },
  "output": {
    "goal": {
      "blocked": {
        "cause": "person",
        "code": "example",
        "fix": "example",
        "missed": 1,
        "short": "example",
        "since": 1760000000000,
        "until": 1760000000000,
        "what": "example"
      },
      "budget": {
        "spendMicros": 1,
        "turns": 1
      },
      "checkins": 1,
      "createdAt": 1760000000000,
      "createdBy": "example",
      "deadline": 1760000000000,
      "ended": "done",
      "endedAt": 1760000000000,
      "finish": {
        "direction": "up",
        "items": [
          {
            "done": true,
            "id": "example",
            "taskId": "tsk_a1b2c3",
            "text": "example"
          }
        ],
        "kind": "number",
        "line": "Luma registrations for Lab 8 reach 300 by Friday",
        "source": {
          "action": "example",
          "automationId": "aut_a1b2c3",
          "connectionId": "con_a1b2c3",
          "connector": "hubspot",
          "filter": {},
          "input": {},
          "kind": "records",
          "label": "Luma, Lab 8 registrations",
          "number": "booked call",
          "path": "meta.total",
          "server": "example",
          "tool": "example",
          "type": "contact",
          "watchId": "wch_a1b2c3"
        },
        "target": 1,
        "unit": "registrations"
      },
      "folderId": "fld_a1b2c3",
      "helpers": [
        {
          "id": "agt_a1b2c3",
          "kind": "person"
        }
      ],
      "id": "gol_a1b2c3",
      "lastCheckinAt": 1760000000000,
      "leadAgentId": "agt_a1b2c3",
      "mayControl": true,
      "mayCount": true,
      "nextCheckinAt": 1760000000000,
      "outcome": "example",
      "owner": "usr_a1b2c3",
      "pausedAt": 1760000000000,
      "pausedBy": "example",
      "permissions": [
        {
          "act": "send",
          "granted": true,
          "label": "Send email from the Lab template",
          "target": "mail.send"
        }
      ],
      "progress": {
        "error": "example",
        "items": 1,
        "itemsDone": 1,
        "percent": 1,
        "readAt": 1760000000000,
        "start": 1,
        "target": 1,
        "tasks": 1,
        "tasksDone": 1,
        "value": 1
      },
      "projectId": "prj_a1b2c3",
      "quiet": {
        "from": "22:00",
        "to": "08:00"
      },
      "recordIds": [
        "rec_a1b2c3"
      ],
      "retro": {
        "didNot": [
          "example"
        ],
        "playbook": "example",
        "summary": "example",
        "worked": [
          "example"
        ]
      },
      "rhythm": {
        "at": "09:00",
        "day": 1,
        "every": "day",
        "hours": 1
      },
      "rootTaskId": "tsk_a1b2c3",
      "spentMicros": 1,
      "status": "draft",
      "statusReason": "example",
      "stuckAfter": 1,
      "summary": "example",
      "threadId": "thr_a1b2c3",
      "title": "example",
      "turns": 1,
      "updatedAt": 1760000000000,
      "zone": "Asia/Karachi"
    },
    "overlaps": [
      {
        "goalId": "gol_a1b2c3",
        "recordId": "rec_a1b2c3",
        "title": "example"
      }
    ],
    "plan": {
      "attached": 1,
      "drafted": 1
    },
    "seated": [
      {
        "error": "example",
        "id": "example",
        "inChat": true,
        "kind": "person"
      }
    ]
  }
}
```
