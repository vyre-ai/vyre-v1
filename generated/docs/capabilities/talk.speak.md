# talk.speak

System: one sentence of an agent's voice from the Space's ElevenLabs key, as 16 kHz mono 16-bit audio. Only a huddle asks (huddles.say); a person or an agent calling it directly is refused. The key never leaves the server

| | |
|---|---|
| Module | talk |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | member |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | key |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/talk/speak |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  idempotencyKey: string;
  text: string;
  voice: string;
  requestId: string;
  model?: string;
  threadId?: string;
};
```

## Output

```ts
type Out = {
  requestId: string;
  audio?: string;
  spoken?: boolean;
  format?: string;
  ms?: number;
  characters: number;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- provider.auth_failed
- provider.network
- provider.rate_limited
- provider.unavailable
- validation.bad_input
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "idempotencyKey": "idem_1",
    "model": "eleven_flash_v2_5",
    "requestId": "example",
    "text": "Three items, about twelve minutes.",
    "threadId": "thr_a1b2c3",
    "voice": "21m00Tcm4TlvDq8ikWAM"
  },
  "output": {
    "audio": "example",
    "characters": 1,
    "format": "pcm_16000",
    "ms": 1,
    "requestId": "example",
    "spoken": true
  }
}
```
