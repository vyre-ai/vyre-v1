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
| Gate | authority (data) when gate.persons_draft(input) |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/dashboard/save |
| MCP tool | dashboard_save (records, deferred) |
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
    places?: Array<{
        list: string;
        x: number;
        y: number;
      }>;
  };
};
```

## Output

```ts
type Out = {
  ok: boolean;
  draftAt: number;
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
      ],
      "places": [
        {
          "list": "customer",
          "x": 1,
          "y": 1
        }
      ]
    }
  },
  "output": {
    "draftAt": 1760000000000,
    "ok": true
  }
}
```
