# dashboard.save

Keep your own draft of the Dashboard page; nobody else sees it

| | |
|---|---|
| Module | dashboard |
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
| HTTP | POST /v1/dashboard/save |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  page: {
    items: Array<{
        name: string;
        x: number;
        y: number;
        size: number;
      }>;
    links: Array<{
        from: string;
        to: string;
        verb: string;
      }>;
  };
};
```

## Output

```ts
type Out = {
  ok: boolean;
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
    "page": {
      "items": [
        {
          "name": "Booked call",
          "size": 28,
          "x": 1,
          "y": 1
        }
      ],
      "links": [
        {
          "from": "Booked call",
          "to": "Booked call",
          "verb": "brings"
        }
      ]
    }
  },
  "output": {
    "ok": true
  }
}
```
