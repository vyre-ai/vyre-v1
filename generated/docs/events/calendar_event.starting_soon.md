# calendar_event.starting_soon

A meeting starts in 60, 15 or 5 minutes

| | |
|---|---|
| Module | calendar |
| Schema version | 1 |
| Subject | entity at /eventId |
| Visibility | space |
| Label | subject |
| Replay | pure |
| Automation trigger | A meeting starts soon |
| Notification | none |
| Retention | default |

## Payload

```ts
type Payload = {
  eventId: string;
  calendarId: string;
  startsAt: number;
  minutes: number;
  attendeeCount: number;
  private: boolean;
  ownerId?: string;
  bookedByAgentId?: string;
};
```
