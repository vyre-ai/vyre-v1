# dashboard.get

The Dashboard page you see: your own draft if you have one, else the company's

| | |
|---|---|
| Module | dashboard |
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
| HTTP | POST /v1/dashboard/get |
| MCP tool | dashboard_get (records, deferred) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = Record<string, unknown>;
```

## Output

```ts
type Out = {
  page?: {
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
  mine: boolean;
  draftAt?: number;
  canPublish: boolean;
  zone: string;
  answered?: Array<string>;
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
    "answered": [
      "example"
    ],
    "canPublish": true,
    "draftAt": 1760000000000,
    "mine": true,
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
    },
    "zone": "example"
  }
}
```
