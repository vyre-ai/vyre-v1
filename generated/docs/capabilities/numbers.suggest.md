# numbers.suggest

Suggest what a number or a kind of thing (a customer) means, or a change to it. Nothing changes until a person approves

| | |
|---|---|
| Module | numbers |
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
| HTTP | POST /v1/numbers/suggest |
| MCP tool | numbers_suggest (records) |
| CLI | none |
| Emits | numbers.suggested, numbers.review_due |

## Input

```ts
type In = {
  name: string;
  sentence: string;
  rule: {
    kind: "records" | "typed" | "tasks";
    type?: string;
    filter?: unknown;
    by?: string;
    sum?: string;
  };
  keeper?: string;
};
```

## Output

```ts
type Out = {
  suggestionId: string;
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
    "keeper": "example",
    "name": "booked call",
    "rule": {
      "by": "example",
      "filter": {},
      "kind": "records",
      "sum": "example",
      "type": "meeting"
    },
    "sentence": "A call the client agreed to, counted on the day of the call"
  },
  "output": {
    "suggestionId": "example"
  }
}
```
