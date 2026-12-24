# numbers.review_due

Suggested meanings are waiting for an admin, brought up once a week

| | |
|---|---|
| Module | numbers |
| Schema version | 1 |
| Subject | entity at /names |
| Visibility | space |
| Label | none |
| Replay | pure |
| Automation trigger | no |
| Notification | numbers.review |
| Retention | default |

## Payload

```ts
type Payload = {
  count: number;
  names: string;
};
```
