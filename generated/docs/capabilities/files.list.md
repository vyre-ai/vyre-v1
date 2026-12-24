# files.list

List files and folders in a folder or a section (Personal, Shared with me, Space). deep: every Space file you may see. changed: latest work. q: name filter

| | |
|---|---|
| Module | files |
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
| HTTP | POST /v1/files/list |
| MCP tool | files_list (files) |
| CLI | vyre files ls |
| Emits | none |

## Input

```ts
type In = {
  section?: "personal" | "shared" | "space";
  folder?: string;
  kind?: "text" | "markdown" | "document" | "spreadsheet" | "presentation" | "pdf" | "image" | "video" | "audio" | "code" | "archive" | "google_native" | "other";
  sort?: "name" | "updated" | "size" | "kind";
  dir?: "asc" | "desc";
  deep?: boolean;
  changed?: boolean;
  q?: string;
  cursor?: string;
  limit?: number;
};
```

## Output

```ts
type Out = {
  files: Array<{
      fileId: string;
      folderId: string;
      name: string;
      kind: "text" | "markdown" | "document" | "spreadsheet" | "presentation" | "pdf" | "image" | "video" | "audio" | "code" | "archive" | "google_native" | "other";
      mime: string;
      size: number;
      version: number;
      label: number;
      ownerId: string;
      createdAt: number;
      updatedAt: number;
      updatedBy: string;
      source?: {
        mountId: string;
        provider: string;
      };
      deletedAt?: number;
      thumb: boolean;
      holds: number;
      starred?: boolean;
      conflict?: boolean;
    }>;
  folders: Array<{
      folderId: string;
      parentId?: string;
      name: string;
      path: string;
      fileCount: number;
      folderCount: number;
      scope: "personal" | "space";
      label: number;
      source?: {
        mountId: string;
        provider: string;
      };
      git: boolean;
      reviewChanges: boolean;
      subject?: {
        kind: "agent" | "project" | "space";
        id?: string;
      };
      deletedAt?: number;
      updatedAt?: number;
      createdBy?: string;
    }>;
  next?: string;
  total?: number;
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
    "changed": true,
    "cursor": "example",
    "deep": true,
    "dir": "asc",
    "folder": "fld_a1b2c3",
    "kind": "text",
    "limit": 1,
    "q": "example",
    "section": "personal",
    "sort": "name"
  },
  "output": {
    "files": [
      {
        "conflict": true,
        "createdAt": 1760000000000,
        "deletedAt": 1760000000000,
        "fileId": "fil_a1b2c3",
        "folderId": "fld_a1b2c3",
        "holds": 1,
        "kind": "text",
        "label": 1,
        "mime": "example",
        "name": "example",
        "ownerId": "example",
        "size": 1,
        "source": {
          "mountId": "mnt_a1b2c3",
          "provider": "example"
        },
        "starred": true,
        "thumb": true,
        "updatedAt": 1760000000000,
        "updatedBy": "example",
        "version": 1
      }
    ],
    "folders": [
      {
        "createdBy": "example",
        "deletedAt": 1760000000000,
        "fileCount": 1,
        "folderCount": 1,
        "folderId": "fld_a1b2c3",
        "git": true,
        "label": 1,
        "name": "example",
        "parentId": "fld_a1b2c3",
        "path": "Projects/Probate GTM",
        "reviewChanges": true,
        "scope": "personal",
        "source": {
          "mountId": "mnt_a1b2c3",
          "provider": "example"
        },
        "subject": {
          "id": "agt_a1b2c3",
          "kind": "agent"
        },
        "updatedAt": 1760000000000
      }
    ],
    "next": "example",
    "total": 1
  }
}
```
