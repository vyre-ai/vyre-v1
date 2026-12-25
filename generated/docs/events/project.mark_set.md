# project.mark_set

A manager picked the project's mark, or took it off

| | |
|---|---|
| Module | projects |
| Schema version | 1 |
| Subject | project at /projectId |
| Visibility | space |
| Label | none |
| Replay | pure |
| Automation trigger | no |
| Notification | none |
| Retention | default |

## Payload

```ts
type Payload = {
  projectId: string;
  mark?: "folder" | "globe" | "phone" | "mail" | "chat" | "calendar" | "chart" | "money" | "cart" | "people" | "building" | "scales" | "book" | "pen" | "camera" | "code" | "wrench" | "truck" | "heart" | "rocket" | "star" | "flag";
  by: string;
};
```
