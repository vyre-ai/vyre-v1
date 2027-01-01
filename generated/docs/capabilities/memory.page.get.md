# memory.page.get

Open a page by id or title: its facts, Notes, [[links]] and what links to it

| | |
|---|---|
| Module | memory |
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
| HTTP | POST /v1/memory/page/get |
| MCP tool | memory_open_page (memory) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  pageId?: string;
  title?: string;
  layer?: "person" | "agent" | "project" | "space";
  agentId?: string;
  projectId?: string;
  threadId?: string;
};
```

## Output

```ts
type Out = {
  page: {
    pageId: string;
    title: string;
    kind: "person" | "client" | "project" | "agent" | "record" | "topic" | "decision" | "site";
    layer: "person" | "agent" | "project" | "space";
    ownerRef: string;
    agentId?: string;
    projectId?: string;
    subjectRef?: string;
    version: number;
    createdAt: number;
    updatedAt: number;
    trashedAt?: number;
    archivedAt?: number;
    subtitle?: string;
    blurb?: string;
    visibleTo?: string;
  };
  notes: string;
  facts: Array<{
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
    }>;
  links: Array<{
      label: string;
      title: string;
      pageId?: string;
      evidence: string;
    }>;
  backlinks: Array<{
      kind: "page" | "chat" | "run" | "record";
      ref: string;
      title: string;
      quote: string;
      link?: string;
      at: number;
      label?: string;
    }>;
  versions: number;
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
    "agentId": "agt_a1b2c3",
    "layer": "person",
    "pageId": "example",
    "projectId": "prj_a1b2c3",
    "threadId": "thr_a1b2c3",
    "title": "example"
  },
  "output": {
    "backlinks": [
      {
        "at": 1760000000000,
        "kind": "page",
        "label": "example",
        "link": "example",
        "quote": "example",
        "ref": "example",
        "title": "example"
      }
    ],
    "facts": [
      {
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
      }
    ],
    "links": [
      {
        "evidence": "example",
        "label": "example",
        "pageId": "example",
        "title": "example"
      }
    ],
    "notes": "example",
    "page": {
      "agentId": "agt_a1b2c3",
      "archivedAt": 1760000000000,
      "blurb": "example",
      "createdAt": 1760000000000,
      "kind": "person",
      "layer": "person",
      "ownerRef": "example",
      "pageId": "example",
      "projectId": "prj_a1b2c3",
      "subjectRef": "example",
      "subtitle": "example",
      "title": "example",
      "trashedAt": 1760000000000,
      "updatedAt": 1760000000000,
      "version": 1,
      "visibleTo": "example"
    },
    "versions": 1
  }
}
```
