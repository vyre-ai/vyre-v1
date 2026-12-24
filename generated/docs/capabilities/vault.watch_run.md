# vault.watch_run

System: the sandbox's sweep keeps, lists and drops the paid runs it is still asking after (run id, item, key handle, chat; never a value)

| | |
|---|---|
| Module | vault |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | view |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | sensitive |
| Team Space only | no |
| HTTP | POST /v1/vault/watch_run |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  op: "add" | "done" | "list" | "rules";
  host?: string;
  runId?: string;
  itemId?: string;
  ref?: string;
  asker?: string;
  hosts?: Array<string>;
  paths?: Array<string>;
  methods?: Array<string>;
  places?: Array<string>;
  threadId?: string;
  turnId?: string;
  since?: number;
  expiresAt?: number;
};
```

## Output

```ts
type Out = {
  ok: boolean;
  runs?: Array<Record<string, unknown>>;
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
    "asker": "example",
    "expiresAt": 1,
    "host": "example",
    "hosts": [
      "example"
    ],
    "itemId": "vit_a1b2c3",
    "methods": [
      "example"
    ],
    "op": "add",
    "paths": [
      "example"
    ],
    "places": [
      "example"
    ],
    "ref": "example",
    "runId": "example",
    "since": 1,
    "threadId": "example",
    "turnId": "example"
  },
  "output": {
    "ok": true,
    "runs": [
      {}
    ]
  }
}
```
