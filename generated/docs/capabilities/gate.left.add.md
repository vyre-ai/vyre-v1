# gate.left.add

System: an agent left something undone in a chat on Never ask. The server says it for a refused step, the chat for a question or a command it kept

| | |
|---|---|
| Module | gate |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | view |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | none |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/gate/left/add |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  what: "refused" | "answer" | "command";
  person?: string;
  agentId?: string;
  threads: Array<string>;
  capName?: string;
  act?: "send" | "post" | "pay" | "delete" | "transfer" | "enroll_node" | "connection_change" | "push_protected" | "secret_export" | "site_promote" | "deploy" | "signature_send" | "spend_raise" | "signin_change" | "admit" | "authority" | "access" | "install" | "approve" | "github_approval" | "agent_erase";
  input: unknown;
  messageId?: string;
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

## Example

```json
{
  "name": "example",
  "input": {
    "act": "send",
    "agentId": "agt_a1b2c3",
    "capName": "example",
    "input": {},
    "messageId": "msg_a1b2c3",
    "person": "usr_a1b2c3",
    "threads": [
      "thr_a1b2c3"
    ],
    "what": "refused"
  },
  "output": {
    "ok": true
  }
}
```
