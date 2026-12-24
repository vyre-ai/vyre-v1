# kits.update

Update a Kit to a newer version of its channel

| | |
|---|---|
| Module | kits |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | kits.install |
| Grant level | manage |
| Risk | high |
| Resource | kit (/kitId) |
| Gate | authority (code) when kits.brings_code(input) |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/kits/update |
| MCP tool | kits_update (sites) |
| CLI | none |
| Emits | kit.updated |

## Input

```ts
type In = {
  kitId: string;
  version?: string;
};
```

## Output

```ts
type Out = {
  kit: {
    kitId: string;
    key: string;
    title: string;
    version: string;
    channel: "stable" | "beta";
    installed: boolean;
    contents: Array<"ui" | "structure" | "steps" | "tools">;
    offer?: {
      title: string;
      summary: string;
      words: Array<string>;
      first: string;
      type: string;
    };
  };
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "kitId": "kit_a1b2c3",
    "version": "example"
  },
  "output": {
    "kit": {
      "channel": "stable",
      "contents": [
        "ui"
      ],
      "installed": true,
      "key": "example",
      "kitId": "kit_a1b2c3",
      "offer": {
        "first": "example",
        "summary": "example",
        "title": "example",
        "type": "example",
        "words": [
          "example"
        ]
      },
      "title": "example",
      "version": "example"
    }
  }
}
```
