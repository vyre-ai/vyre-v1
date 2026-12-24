# sites.artifact_open

A short-lived address that opens an artifact for the asker

| | |
|---|---|
| Module | sites |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | view |
| Risk | medium |
| Resource | site (/artifactId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/sites/artifact_open |
| MCP tool | sites_artifact_open (sites) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  artifactId: string;
};
```

## Output

```ts
type Out = {
  path: string;
  url?: string;
  expiresAt: number;
  checked?: boolean;
  title?: string;
  updatedAt?: number;
  versions?: Array<{
      n: number;
      by: string;
      byName?: string;
      model?: string;
      at: number;
      note?: string;
    }>;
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
    "artifactId": "sit_a1b2c3"
  },
  "output": {
    "checked": true,
    "expiresAt": 1760000000000,
    "path": "example",
    "title": "example",
    "updatedAt": 1760000000000,
    "url": "example",
    "versions": [
      {
        "at": 1760000000000,
        "by": "example",
        "byName": "example",
        "model": "example",
        "n": 1,
        "note": "example"
      }
    ]
  }
}
```
