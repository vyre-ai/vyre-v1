# checkpoint.rule_changed

A person changed how long one turn may run before it stops to ask

| | |
|---|---|
| Module | engine |
| Schema version | 1 |
| Subject | entity at /scope |
| Visibility | space |
| Label | none |
| Replay | pure |
| Automation trigger | no |
| Notification | none |
| Retention | default |

## Payload

```ts
type Payload = {
  scope: string;
  scopeId?: string;
  by: string;
  removed: boolean;
};
```
