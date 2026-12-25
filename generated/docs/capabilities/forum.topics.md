# forum.topics

Topics you may see, newest first

| | |
|---|---|
| Module | forum |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | member |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/forum/topics |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = Record<string, unknown>;
```

## Output

```ts
type Out = {
  topics: Array<{
      topicId?: string;
      projectId?: string;
      name?: string;
      for?: "everyone" | "people" | "me";
      people?: Array<string>;
      lastAt: number;
      yours?: "follow" | "mute";
    }>;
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
  "input": {},
  "output": {
    "topics": [
      {
        "for": "everyone",
        "lastAt": 1760000000000,
        "name": "example",
        "people": [
          "usr_a1b2c3"
        ],
        "projectId": "prj_a1b2c3",
        "topicId": "top_a1b2c3",
        "yours": "follow"
      }
    ]
  }
}
```
