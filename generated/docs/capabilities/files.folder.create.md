# files.folder.create

Create a folder

| | |
|---|---|
| Module | files |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | files.write |
| Grant level | edit |
| Risk | medium |
| Resource | folder (create under /parentId) |
| Gate | none |
| Idempotency | key |
| Offline | queue |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/files/folder/create |
| MCP tool | files_folder_create (files) |
| CLI | none |
| Emits | folder.created |

## Input

```ts
type In = {
  parentId: string;
  name: string;
  reviewChanges?: boolean;
  subject?: {
    kind: "agent" | "project";
    id: string;
  };
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  folder: {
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
  };
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input
- validation.duplicate

## Example

```json
{
  "name": "example",
  "input": {
    "idempotencyKey": "idem_1",
    "name": "example",
    "parentId": "fld_a1b2c3",
    "reviewChanges": true,
    "subject": {
      "id": "agt_a1b2c3",
      "kind": "agent"
    }
  },
  "output": {
    "folder": {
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
  }
}
```
