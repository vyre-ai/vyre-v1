# tv.show

The TV's slides in order, each with its figure as it is now

| | |
|---|---|
| Module | tv |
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
| HTTP | POST /v1/tv/show |
| MCP tool | tv_show (records, deferred) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = Record<string, unknown>;
```

## Output

```ts
type Out = {
  slides: Array<{
      id: string;
      kind: "number" | "text" | "clock" | "countdown";
      number?: string;
      period?: "today" | "week" | "month" | "quarter" | "year";
      as?: "number" | "bar" | "places";
      goal?: number;
      by?: string;
      title?: string;
      text?: string;
      date?: string;
      colour?: "coral" | "tangerine" | "honey" | "peach" | "moss" | "lagoon" | "sky" | "rose" | "cocoa" | "berry" | "stone";
      seconds?: number;
      figure?: {
        known: boolean;
        value?: number;
        currency?: string;
        was?: number;
        wasName?: string;
        periodName?: string;
        ask?: string;
        why?: string;
        keeper?: string;
      };
    }>;
  today: string;
  canChange: boolean;
  place?: string;
  screens?: Array<string>;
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
  "input": {},
  "output": {
    "canChange": true,
    "place": "example",
    "screens": [
      "example"
    ],
    "slides": [
      {
        "as": "number",
        "by": "2026-12-31",
        "colour": "coral",
        "date": "2026-12-31",
        "figure": {
          "ask": "example",
          "currency": "example",
          "keeper": "example",
          "known": true,
          "periodName": "example",
          "value": 1,
          "was": 1,
          "wasName": "example",
          "why": "example"
        },
        "goal": 1,
        "id": "example",
        "kind": "number",
        "number": "booked call",
        "period": "today",
        "seconds": 5,
        "text": "example",
        "title": "example"
      }
    ],
    "today": "2026-12-31"
  }
}
```
