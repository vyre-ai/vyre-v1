# projects.set

Set how the project stands (null: from its late tasks), or its mark, a small picture (null: none)

| | |
|---|---|
| Module | projects |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | manage |
| Risk | medium |
| Resource | project (/projectId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/projects/set |
| MCP tool | projects_set (records) |
| CLI | none |
| Emits | project.health_set, project.mark_set |

## Input

```ts
type In = {
  projectId: string;
  health?: ("on" | "risk" | "off" | "hold" | "done") | null;
  mark?: ("folder" | "globe" | "phone" | "mail" | "chat" | "calendar" | "chart" | "money" | "cart" | "people" | "building" | "scales" | "book" | "pen" | "camera" | "code" | "wrench" | "truck" | "heart" | "rocket" | "star" | "flag") | null;
};
```

## Output

```ts
type Out = {
  health?: "on" | "risk" | "off" | "hold" | "done";
  setBy?: string;
  at?: number;
  mark?: "folder" | "globe" | "phone" | "mail" | "chat" | "calendar" | "chart" | "money" | "cart" | "people" | "building" | "scales" | "book" | "pen" | "camera" | "code" | "wrench" | "truck" | "heart" | "rocket" | "star" | "flag";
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
    "health": "on",
    "mark": "folder",
    "projectId": "prj_a1b2c3"
  },
  "output": {
    "at": 1760000000000,
    "health": "on",
    "mark": "folder",
    "setBy": "usr_a1b2c3"
  }
}
```
