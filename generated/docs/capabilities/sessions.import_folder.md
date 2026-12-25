# sessions.import_folder

Bring the instructions and memory from the owner's computer in as pages, keys cut out: into the project of the repo, or without a repo private to the owner. A page changed in Vyre since stays

| | |
|---|---|
| Module | import |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | chats.private |
| Grant level | edit |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/sessions/import_folder |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  consent: {
    previewedAt: number;
    confirmedAt: number;
  };
  repo?: {
    remote?: string;
    root: string;
  };
  items: Array<{
      kind: "instructions" | "memory";
      name: string;
      text: string;
    }>;
};
```

## Output

```ts
type Out = {
  projectId?: string;
  pages: Array<{
      title: string;
      state: "new" | "updated" | "same" | "kept";
    }>;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "consent": {
      "confirmedAt": 1760000000000,
      "previewedAt": 1760000000000
    },
    "items": [
      {
        "kind": "instructions",
        "name": "example",
        "text": "example"
      }
    ],
    "repo": {
      "remote": "example",
      "root": "example"
    }
  },
  "output": {
    "pages": [
      {
        "state": "new",
        "title": "example"
      }
    ],
    "projectId": "prj_a1b2c3"
  }
}
```
