# memory.remember

Remember something, with where it came from; in your own layer it is current at once, a shared layer follows its review rule

| | |
|---|---|
| Module | memory |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | edit |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/memory/remember |
| MCP tool | memory_remember (memory) |
| CLI | vyre memory remember |
| Emits | memory.fact_proposed, memory.fact_accepted, memory.learned |

## Input

```ts
type In = {
  text: string;
  layer?: "person" | "agent" | "project" | "space";
  agentId?: string;
  projectId?: string;
  kind?: string;
  threadId?: string;
  sourceRef?: string;
};
```

## Output

```ts
type Out = {
  fact: {
    factId: string;
    layer: "person" | "agent" | "project" | "space";
    ownerRef: string;
    agentId?: string;
    noteId?: string;
    text: string;
    validFrom: number;
    validTo?: number;
    learnedAt: number;
    closedAt?: number;
    sourceKind: "chat" | "channel" | "task" | "record" | "run" | "journey" | "manual";
    sourceRef: string;
    sourceLink?: string;
    status: "proposed" | "current" | "closed" | "removed";
    lowRisk?: boolean;
    trashedAt?: number;
    trashReason?: string;
    archivedAt?: number;
    kind?: string;
    lesson?: {
      how?: "edit" | "refuse" | "reverse" | "rewrite" | "heart";
      used: number;
      scope: "you" | "proposed" | "space";
      sent?: boolean;
    };
    subject?: {
      pageId: string;
      title: string;
      kind: string;
    };
    sourceTitle?: string;
    by?: string;
    byKind?: "person" | "agent" | "upkeep" | "system";
    versions?: number;
  };
  merged: boolean;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.provider_label
- validation.bad_input

## Example

```json
{
  "name": "example",
  "input": {
    "agentId": "agt_a1b2c3",
    "kind": "preference",
    "layer": "person",
    "projectId": "prj_a1b2c3",
    "sourceRef": "example",
    "text": "example",
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "fact": {
      "agentId": "agt_a1b2c3",
      "archivedAt": 1760000000000,
      "by": "example",
      "byKind": "person",
      "closedAt": 1760000000000,
      "factId": "fct_a1b2c3",
      "kind": "example",
      "layer": "person",
      "learnedAt": 1760000000000,
      "lesson": {
        "how": "edit",
        "scope": "you",
        "sent": true,
        "used": 1
      },
      "lowRisk": true,
      "noteId": "not_a1b2c3",
      "ownerRef": "agt_a1b2c3",
      "sourceKind": "chat",
      "sourceLink": "example",
      "sourceRef": "example",
      "sourceTitle": "example",
      "status": "proposed",
      "subject": {
        "kind": "example",
        "pageId": "example",
        "title": "example"
      },
      "text": "example",
      "trashReason": "example",
      "trashedAt": 1760000000000,
      "validFrom": 1760000000000,
      "validTo": 1760000000000,
      "versions": 1
    },
    "merged": true
  }
}
```
