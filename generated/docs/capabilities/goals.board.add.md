# goals.board.add

Write one line on the Decisions page: a question, a decision or a fact. Append only. An agent's fact needs its evidence

| | |
|---|---|
| Module | goals |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | member |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/goals/board/add |
| MCP tool | goals_board_add (tasks, deferred) |
| CLI | none |
| Emits | goal.updated |

## Input

```ts
type In = {
  goalId: string;
  kind: "question" | "decision" | "fact";
  text: string;
  evidence?: {
    kind: "ledger" | "file";
    id: string;
    note?: string;
  };
  disagreesWith?: string;
  answers?: string;
};
```

## Output

```ts
type Out = {
  line: {
    id: string;
    kind: "question" | "decision" | "fact";
    text: string;
    by: {
      kind: "person" | "agent" | "group" | "role";
      id: string;
    };
    at: number;
    evidence?: {
      kind: string;
      id: string;
      note: string;
    };
    clash?: string;
    answers?: string;
    answered?: boolean;
    ask?: boolean;
    waitingOn?: {
      kind: "person" | "agent" | "group" | "role";
      id: string;
    };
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
    "answers": "example",
    "disagreesWith": "example",
    "evidence": {
      "id": "l-reply-kind",
      "kind": "ledger",
      "note": "example"
    },
    "goalId": "gol_a1b2c3",
    "kind": "question",
    "text": "example"
  },
  "output": {
    "line": {
      "answered": true,
      "answers": "example",
      "ask": true,
      "at": 1760000000000,
      "by": {
        "id": "agt_a1b2c3",
        "kind": "person"
      },
      "clash": "example",
      "evidence": {
        "id": "example",
        "kind": "example",
        "note": "example"
      },
      "id": "f3",
      "kind": "question",
      "text": "example",
      "waitingOn": {
        "id": "agt_a1b2c3",
        "kind": "person"
      }
    }
  }
}
```
