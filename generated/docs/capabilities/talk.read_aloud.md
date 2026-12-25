# talk.read_aloud

Read one sentence of a chat message aloud to the person asking, from the Space's ElevenLabs key, as 16 kHz mono 16-bit audio. Ask part by part; stop asking to stop. The key never leaves the server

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
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/talk/read_aloud |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  threadId: string;
  messageId: string;
  seq: number;
  part: number;
};
```

## Output

```ts
type Out = {
  part: number;
  parts: number;
  audio: string;
  format: string;
  ms: number;
  cut: boolean;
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
    "messageId": "msg_a1b2c3",
    "part": 1,
    "seq": 1,
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "audio": "example",
    "cut": true,
    "format": "pcm_16000",
    "ms": 1,
    "part": 1,
    "parts": 1
  }
}
```
