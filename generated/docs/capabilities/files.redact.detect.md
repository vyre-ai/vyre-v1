# files.redact.detect

Find things to redact: names from Records, SSNs, dates of birth, account and case numbers, phones, emails and addresses, by pattern checks on the server (no AI reads the file)

| | |
|---|---|
| Module | files |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | view |
| Risk | low |
| Resource | file (/fileId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/files/redact/detect |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  fileId: string;
  names?: Array<string>;
};
```

## Output

```ts
type Out = {
  suggestions: Array<{
      kind: string;
      label: string;
      text: string;
      count: number;
    }>;
  textLayer: boolean;
  gaps: Array<"contacts" | "text" | "text_cut">;
  checkedBy: "patterns";
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "fileId": "fil_a1b2c3",
    "names": [
      "example"
    ]
  },
  "output": {
    "checkedBy": "patterns",
    "gaps": [
      "contacts"
    ],
    "suggestions": [
      {
        "count": 1,
        "kind": "example",
        "label": "example",
        "text": "example"
      }
    ],
    "textLayer": true
  }
}
```
