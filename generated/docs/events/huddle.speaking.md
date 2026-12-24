# huddle.speaking

Who is speaking: a person or an agent started or stopped. cutOff is set on an agent a person talked over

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
| Retention | run_logs |

## Payload

```ts
type Payload = {
  huddleId: string;
  who: string;
  kind: "person" | "agent" | "outside";
  on: boolean;
  cutOff?: boolean;
  floor: string | null;
};
```
