# huddle.invited

An outside guest was brought; whoever delivers rings or sends the link reads the contact from the huddle, not from here

| | |
|---|---|
| Module | huddles |
| Schema version | 1 |
| Subject | entity at /huddleId |
| Visibility | participants |
| Label | none |
| Replay | pure |
| Automation trigger | no |
| Notification | none |
| Retention | transcripts |

## Payload

```ts
type Payload = {
  huddleId: string;
  who: string;
  via: "member" | "phone" | "email" | "link";
  by: string;
};
```
