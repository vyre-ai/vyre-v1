# numbers.things

What the business is made of: each list is a thing, with how it connects, the kinds the company has named (a meaning that counts rows, such as a customer) and what you may do with it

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
| HTTP | POST /v1/numbers/things |
| MCP tool | numbers_things (records) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = Record<string, unknown>;
```

## Output

```ts
type Out = {
  things: Array<{
      list: string;
      one: string;
      many: string;
      kinds: Array<{
          name: string;
          sentence: string;
          version: number;
        }>;
      links: Array<{
          to: string;
          via: string;
        }>;
      can: Array<"add" | "change" | "remove">;
    }>;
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
    "things": [
      {
        "can": [
          "add"
        ],
        "kinds": [
          {
            "name": "booked call",
            "sentence": "A call the client agreed to, counted on the day of the call",
            "version": 1
          }
        ],
        "links": [
          {
            "to": "example",
            "via": "example"
          }
        ],
        "list": "example",
        "many": "example",
        "one": "example"
      }
    ]
  }
}
```
