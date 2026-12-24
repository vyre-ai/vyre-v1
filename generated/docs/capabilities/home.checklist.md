# home.checklist

The first-run checklist: seven items, hidden once all are done or dismissed

| | |
|---|---|
| Module | home |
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
| HTTP | POST /v1/home/checklist |
| MCP tool | home_checklist (meta) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = Record<string, unknown>;
```

## Output

```ts
type Out = {
  visible: boolean;
  items: Array<{
      key: "enter_license" | "license_other" | "license_grace" | "connect_ai_account" | "photo_and_title" | "connect_mailbox_and_calendar" | "meet_assistant" | "open_first_project" | "import" | "invite_someone";
      title: string;
      done: boolean;
      ask?: string;
      askName?: string;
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
    "items": [
      {
        "ask": "example",
        "askName": "example",
        "done": true,
        "key": "enter_license",
        "title": "example"
      }
    ],
    "visible": true
  }
}
```
