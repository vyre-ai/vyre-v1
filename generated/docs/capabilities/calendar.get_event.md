# calendar.get_event

Read one event with attendees, agenda, linked records and meeting, your own answer and how it repeats

| | |
|---|---|
| Module | calendar |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | view |
| Risk | low |
| Resource | entity (/eventId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/calendar/get_event |
| MCP tool | calendar_get_event (inbox) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  eventId: string;
};
```

## Output

```ts
type Out = {
  event: {
    id: string;
    version?: number;
    updatedAt?: number;
    calendarId: string;
    title: string;
    startsAt: number;
    endsAt: number;
    allDay: boolean;
    location?: string;
    joinUrl?: string;
    joinProvider: "zoom" | "meet" | "teams" | "none";
    description?: string;
    agenda?: string;
    attendees: Array<{
        email: string;
        name?: string;
        contactId?: string;
        optional?: boolean;
        response?: "needs_action" | "accepted" | "declined" | "tentative";
      }>;
    organizer?: string;
    recordIds: Array<string>;
    meetingId?: string;
    status: "confirmed" | "tentative" | "canceled";
    bookedByAgentId?: string;
    fromBookingPage?: string;
    seriesId?: string;
    conference?: {
      provider: "meet" | "zoom" | "teams" | "webex" | "whereby" | "around" | "other";
      url?: string;
      meetingId?: string;
      passcode?: string;
      dialIns: Array<{
          number: string;
          pin?: string;
          label?: string;
        }>;
    };
  };
  mine?: {
    email: string;
    response: "needs_action" | "accepted" | "declined" | "tentative";
  };
  repeats?: "day" | "weekday" | "week" | "two_weeks" | "month" | "other";
  own?: boolean;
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
    "eventId": "cev_a1b2c3"
  },
  "output": {
    "event": {
      "agenda": "example",
      "allDay": true,
      "attendees": [
        {
          "contactId": "rec_a1b2c3",
          "email": "maya@example.com",
          "name": "example",
          "optional": true,
          "response": "needs_action"
        }
      ],
      "bookedByAgentId": "agt_a1b2c3",
      "calendarId": "cld_a1b2c3",
      "conference": {
        "dialIns": [
          {
            "label": "example",
            "number": "example",
            "pin": "example"
          }
        ],
        "meetingId": "example",
        "passcode": "example",
        "provider": "meet",
        "url": "example"
      },
      "description": "example",
      "endsAt": 1760000000000,
      "fromBookingPage": "frm_a1b2c3",
      "id": "cev_a1b2c3",
      "joinProvider": "zoom",
      "joinUrl": "example",
      "location": "example",
      "meetingId": "rec_a1b2c3",
      "organizer": "maya@example.com",
      "recordIds": [
        "rec_a1b2c3"
      ],
      "seriesId": "example",
      "startsAt": 1760000000000,
      "status": "confirmed",
      "title": "example",
      "updatedAt": 1760000000000,
      "version": 1
    },
    "mine": {
      "email": "maya@example.com",
      "response": "needs_action"
    },
    "own": true,
    "repeats": "day"
  }
}
```
