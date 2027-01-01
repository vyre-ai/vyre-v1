# tasks.create

Create a task

| | |
|---|---|
| Module | tasks |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | edit |
| Risk | medium |
| Resource | task (create under /recordId) |
| Gate | none |
| Idempotency | key |
| Offline | queue |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/tasks/create |
| MCP tool | tasks_create (tasks) |
| CLI | vyre tasks create |
| Emits | task.created, task.requested, task.assigned, task.updated |

## Input

```ts
type In = {
  kind?: "work" | "approve" | "review" | "answer" | "unblock" | "signature";
  title: string;
  summary?: string;
  why?: string;
  blocks?: Array<{
      type: string;
      v?: number;
      data: unknown;
    }>;
  assigned: {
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
  due?: number;
  dueInMinutes?: number;
  dueDay?: string;
  remind?: boolean;
  effort?: number;
  priority?: "urgent" | "high" | "normal" | "low";
  labels?: Array<string>;
  start?: number;
  fields?: Record<string, unknown>;
  recur?: {
    every: "day" | "week" | "month";
    n?: number;
  };
  recordId?: string;
  fileIds?: Array<string>;
  source?: {
    kind: "chat" | "run" | "gate" | "journey" | "meeting" | "goal" | "manual";
    id: string;
  };
  parentTaskId?: string;
  dependsOn?: Array<string>;
  expiresAt?: number;
  relevantUntil?: number;
  doneWhen?: string;
  actions?: Array<{
      key: string;
      label: string;
      note?: "required" | "optional";
    }>;
  notes?: Record<string, string>;
  decisionId?: string;
  payloadHash?: string;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  task: {
    id: string;
    key?: string;
    kind: "work" | "approve" | "review" | "answer" | "unblock" | "signature";
    title: string;
    digest?: string;
    askThreadId?: string;
    askProjectId?: string;
    summary?: string;
    why?: string;
    state: "todo" | "doing" | "in_review" | "awaiting_approval" | "done" | "canceled";
    blocked: boolean;
    blocks: Array<{
        type: string;
        v?: number;
        data: unknown;
      }>;
    actions: Array<{
        key: string;
        label: string;
        note?: "required" | "optional";
      }>;
    assigned: {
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
    takenBy?: string;
    due?: number;
    effort?: number;
    recordId?: string;
    fileIds: Array<string>;
    source?: {
      kind: "chat" | "run" | "gate" | "journey" | "meeting" | "goal" | "manual";
      id: string;
    };
    parentTaskId?: string;
    dependsOn: Array<string>;
    followers: Array<string>;
    workingNotes: Record<string, string>;
    threadId?: string;
    reviewLoops: number;
    snoozedUntil?: number;
    setAside?: boolean;
    expiresAt?: number;
    relevantUntil?: number;
    createdBy: string;
    createdAt: number;
    updatedAt: number;
    version?: number;
    yourTurn?: boolean;
    priority?: "urgent" | "high" | "normal" | "low";
    labels?: Array<string>;
    start?: number;
    fields?: Record<string, unknown>;
    recur?: {
      every: "day" | "week" | "month";
      n?: number;
    };
    workerThread?: string;
    doneWhen?: {
      kind: "vault_item" | "message_sent" | "meeting_ended" | "connection_on";
      key: string;
    };
    archived?: {
      at: number;
      by: string;
      code: "hand" | "asked" | "passed" | "gone" | "quiet";
      why: string;
    };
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
    "actions": [
      {
        "key": "approve",
        "label": "Allow",
        "note": "required"
      }
    ],
    "approver": {
      "id": "usr_a1b2c3",
      "kind": "person"
    },
    "assigned": {
      "id": "usr_a1b2c3",
      "kind": "person"
    },
    "blocks": [
      {
        "data": {},
        "type": "record_card",
        "v": 1
      }
    ],
    "decisionId": "example",
    "dependsOn": [
      "tsk_a1b2c3"
    ],
    "doneWhen": "vault_item:Hosting key",
    "due": 1760000000000,
    "dueDay": "example",
    "dueInMinutes": 1,
    "effort": 1,
    "expiresAt": 1760000000000,
    "fields": {},
    "fileIds": [
      "fil_a1b2c3"
    ],
    "idempotencyKey": "idem_1",
    "kind": "work",
    "labels": [
      "example"
    ],
    "notes": {},
    "parentTaskId": "tsk_a1b2c3",
    "payloadHash": "example",
    "priority": "urgent",
    "recordId": "rec_a1b2c3",
    "recur": {
      "every": "day",
      "n": 1
    },
    "relevantUntil": 1760000000000,
    "remind": true,
    "reviewer": {
      "id": "usr_a1b2c3",
      "kind": "person"
    },
    "source": {
      "id": "run_a1b2c3",
      "kind": "chat"
    },
    "start": 1760000000000,
    "summary": "example",
    "title": "example",
    "why": "example"
  },
  "output": {
    "task": {
      "actions": [
        {
          "key": "approve",
          "label": "Allow",
          "note": "required"
        }
      ],
      "approver": {
        "id": "usr_a1b2c3",
        "kind": "person"
      },
      "archived": {
        "at": 1760000000000,
        "by": "usr_a1b2c3",
        "code": "hand",
        "why": "example"
      },
      "askProjectId": "example",
      "askThreadId": "example",
      "assigned": {
        "id": "usr_a1b2c3",
        "kind": "person"
      },
      "blocked": true,
      "blocks": [
        {
          "data": {},
          "type": "record_card",
          "v": 1
        }
      ],
      "createdAt": 1760000000000,
      "createdBy": "example",
      "dependsOn": [
        "tsk_a1b2c3"
      ],
      "digest": "example",
      "doneWhen": {
        "key": "example",
        "kind": "vault_item"
      },
      "due": 1760000000000,
      "effort": 1,
      "expiresAt": 1760000000000,
      "fields": {},
      "fileIds": [
        "fil_a1b2c3"
      ],
      "followers": [
        "example"
      ],
      "id": "tsk_a1b2c3",
      "key": "VY-123",
      "kind": "work",
      "labels": [
        "example"
      ],
      "parentTaskId": "tsk_a1b2c3",
      "priority": "urgent",
      "recordId": "rec_a1b2c3",
      "recur": {
        "every": "day",
        "n": 1
      },
      "relevantUntil": 1760000000000,
      "reviewLoops": 1,
      "reviewer": {
        "id": "usr_a1b2c3",
        "kind": "person"
      },
      "setAside": true,
      "snoozedUntil": 1760000000000,
      "source": {
        "id": "run_a1b2c3",
        "kind": "chat"
      },
      "start": 1760000000000,
      "state": "todo",
      "summary": "example",
      "takenBy": "usr_a1b2c3",
      "threadId": "thr_a1b2c3",
      "title": "example",
      "updatedAt": 1760000000000,
      "version": 1,
      "why": "example",
      "workerThread": "thr_a1b2c3",
      "workingNotes": {},
      "yourTurn": true
    }
  }
}
```
