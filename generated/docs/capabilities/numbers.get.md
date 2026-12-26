# numbers.get

What one number means: the company's rule, a suggestion waiting, your own meaning

| | |
|---|---|
| Module | numbers |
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
| HTTP | POST /v1/numbers/get |
| MCP tool | numbers_get (records) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  name: string;
};
```

## Output

```ts
type Out = {
  number?: {
    name: string;
    meaning?: {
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
    version: number;
    approvedBy?: string;
    suggestions?: Array<{
        suggestionId: string;
        sentence: string;
        rule: {
          kind: "records" | "typed" | "tasks";
          type?: string;
          filter?: unknown;
          by?: string;
          sum?: string;
        };
        keeper?: string;
        by: string;
        at: number;
      }>;
    yours?: {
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
  };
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
    "name": "booked call"
  },
  "output": {
    "number": {
      "approvedBy": "example",
      "meaning": {
        "keeper": "example",
        "rule": {
          "by": "example",
          "filter": {},
          "kind": "records",
          "sum": "example",
          "type": "meeting"
        },
        "sentence": "A call the client agreed to, counted on the day of the call"
      },
      "name": "booked call",
      "suggestions": [
        {
          "at": 1760000000000,
          "by": "example",
          "keeper": "example",
          "rule": {
            "by": "example",
            "filter": {},
            "kind": "records",
            "sum": "example",
            "type": "meeting"
          },
          "sentence": "A call the client agreed to, counted on the day of the call",
          "suggestionId": "example"
        }
      ],
      "version": 1,
      "yours": {
        "keeper": "example",
        "rule": {
          "by": "example",
          "filter": {},
          "kind": "records",
          "sum": "example",
          "type": "meeting"
        },
        "sentence": "A call the client agreed to, counted on the day of the call"
      }
    }
  }
}
```
