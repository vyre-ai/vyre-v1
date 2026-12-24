# access.client_link

Whether a link that hands a resource to somebody outside the company may work: its maker still sees it, nothing above it is Confidential or Restricted, and the public link setting allows them. Server only

| | |
|---|---|
| Module | access |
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
| HTTP | POST /v1/access/client_link |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  madeBy: string;
  actingFor?: string;
  target: {
    type: "space" | "record_type" | "record" | "project" | "folder" | "file" | "channel" | "thread" | "inbox" | "mailbox" | "vault_folder" | "vault_item" | "automation_group" | "automation" | "agent" | "connector" | "connection" | "site" | "form" | "kit" | "terminal" | "computer" | "task" | "run" | "number" | "domain" | "calendar" | "skill";
    id: string;
  };
};
```

## Output

```ts
type Out = {
  ok: boolean;
  why?: "sees" | "label" | "setting";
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
    "actingFor": "example",
    "madeBy": "example",
    "target": {
      "id": "rec_a1b2c3",
      "type": "space"
    }
  },
  "output": {
    "ok": true,
    "why": "sees"
  }
}
```
