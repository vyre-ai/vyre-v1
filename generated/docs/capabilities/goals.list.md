# goals.list

Goals by scope: mine, the ones I help with, a project, a record, a task, or all I can see

| | |
|---|---|
| Module | goals |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | member |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/goals/list |
| MCP tool | goals_list (tasks) |
| CLI | vyre goals list |
| Emits | none |

## Input

```ts
type In = {
  scope: "mine" | "helping" | "project" | "record" | "task" | "all";
  projectId?: string;
  recordId?: string;
  taskId?: string;
  open?: boolean;
};
```

## Output

```ts
type Out = {
  goals: Array<{
      id: string;
      title: string;
      status: "draft" | "planning" | "active" | "waiting" | "stuck" | "paused" | "done" | "missed" | "stopped";
      statusReason?: string;
      owner: string;
      leadAgentId: string;
      threadId?: string;
      folderId?: string;
      deadline: number;
      nextCheckinAt?: number;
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
      projectId?: string;
      updatedAt: number;
      team?: Array<{
          kind: "person" | "agent" | "group" | "role";
          id: string;
        }>;
      from?: number;
      finish?: {
        kind: "number" | "checklist" | "owner";
        line: string;
        direction?: "up" | "down";
        unit?: string;
      };
      stops?: {
        done: number;
        total: number;
        what: "stages" | "tasks";
        now?: string;
      };
      days?: Array<number>;
      trend?: Array<{
          at: number;
          value: number;
          entered?: {
            kind: "person" | "agent" | "group" | "role";
            id: string;
          };
        }>;
      pace?: "on_pace" | "behind";
      state?: string;
      now?: string;
      question?: {
        taskId: string;
        text: string;
        assigned?: {
          kind: "person" | "agent" | "group" | "role";
          id: string;
        };
        since: number;
      };
      spentMicros?: number;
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
    "open": true,
    "projectId": "prj_a1b2c3",
    "recordId": "rec_a1b2c3",
    "scope": "mine",
    "taskId": "tsk_a1b2c3"
  },
  "output": {
    "goals": [
      {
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
        "days": [
          1
        ],
        "deadline": 1760000000000,
        "finish": {
          "direction": "up",
          "kind": "number",
          "line": "example",
          "unit": "example"
        },
        "folderId": "fld_a1b2c3",
        "from": 1760000000000,
        "id": "gol_a1b2c3",
        "leadAgentId": "agt_a1b2c3",
        "nextCheckinAt": 1760000000000,
        "now": "example",
        "owner": "usr_a1b2c3",
        "pace": "on_pace",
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
        "question": {
          "assigned": {
            "id": "agt_a1b2c3",
            "kind": "person"
          },
          "since": 1760000000000,
          "taskId": "tsk_a1b2c3",
          "text": "example"
        },
        "spentMicros": 1,
        "state": "On pace",
        "status": "draft",
        "statusReason": "example",
        "stops": {
          "done": 1,
          "now": "example",
          "total": 2,
          "what": "stages"
        },
        "team": [
          {
            "id": "agt_a1b2c3",
            "kind": "person"
          }
        ],
        "threadId": "thr_a1b2c3",
        "title": "example",
        "trend": [
          {
            "at": 1760000000000,
            "entered": {
              "id": "agt_a1b2c3",
              "kind": "person"
            },
            "value": 1
          }
        ],
        "updatedAt": 1760000000000
      }
    ]
  }
}
```
