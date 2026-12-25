# tv.add

Add a slide to the TV

| | |
|---|---|
| Module | tv |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | member |
| Risk | medium |
| Resource | space |
| Gate | authority (public) when gate.tv_slide_shown(input) |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/tv/add |
| MCP tool | tv_add (records, deferred) |
| CLI | none |
| Emits | tv.changed |

## Input

```ts
type In = {
  slide: {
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
  };
};
```

## Output

```ts
type Out = {
  id: string;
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
    "slide": {
      "as": "number",
      "by": "2026-12-31",
      "colour": "coral",
      "date": "2026-12-31",
      "goal": 1,
      "kind": "number",
      "number": "booked call",
      "period": "today",
      "seconds": 5,
      "text": "example",
      "title": "example"
    }
  },
  "output": {
    "id": "example"
  }
}
```
