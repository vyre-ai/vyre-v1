# license.changed

A license was entered or installed (the state only, never the code or the file)

| | |
|---|---|
| Module | settings |
| Schema version | 1 |
| Subject | entity at /state |
| Visibility | space |
| Label | none |
| Replay | pure |
| Automation trigger | no |
| Notification | none |
| Retention | audit |

## Payload

```ts
type Payload = {
  state: string;
};
```
