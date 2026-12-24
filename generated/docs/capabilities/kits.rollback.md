# kits.rollback

Roll a Kit back one click

| | |
|---|---|
| Module | kits |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | kits.install |
| Grant level | manage |
| Risk | medium |
| Resource | kit (/kitId) |
| Gate | authority (code) when kits.brings_code(input) |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/kits/rollback |
| MCP tool | kits_rollback (sites) |
| CLI | none |
| Emits | kit.rolled_back |

## Input

```ts
type In = {
  kitId: string;
  toVersion?: string;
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
    "toVersion": "example"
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
