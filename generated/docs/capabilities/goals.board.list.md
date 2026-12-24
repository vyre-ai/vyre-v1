# goals.board.list

The Decisions page: open questions, decisions and facts, each with who wrote it, when and its evidence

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
| HTTP | POST /v1/goals/board/list |
| MCP tool | goals_board_list (tasks, deferred) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  goalId: string;
};
```

## Output

```ts
type Out = {
  questions: Array<{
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
    }>;
  decisions: Array<{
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
    }>;
  facts: Array<{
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
    }>;
  zone: string;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "goalId": "gol_a1b2c3"
  },
  "output": {
    "decisions": [
      {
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
    ],
    "facts": [
      {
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
    ],
    "questions": [
      {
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
    ],
    "zone": "example"
  }
}
```
