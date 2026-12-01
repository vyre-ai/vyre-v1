# sites.list

List sites and artifacts you can see, by section, kind, folder

| | |
|---|---|
| Module | sites |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | view |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/sites/list |
| MCP tool | sites_list (sites) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  section?: "personal" | "shared" | "space";
  folderId?: string;
  kind?: "site" | "artifact";
  cursor?: string;
  limit?: number;
};
```

## Output

```ts
type Out = {
  sites: Array<{
      siteId: string;
      name: string;
      kind: "site" | "app" | "api" | "worker" | "artifact";
      owner: string;
      repoFolderId?: string;
      stagingUrl?: string;
      productionUrl?: string;
      state: "queued" | "building" | "ready" | "failed" | "stopped";
      slug?: string;
      url?: string;
      computerId?: string;
      port?: number;
      folderId?: string;
      service?: string;
      serviceSlug?: string;
      access?: "public" | "password" | "space" | "private";
      live?: boolean;
      blocked?: boolean;
      updatedAt?: number;
      thumb?: string;
      chatId?: string;
      chatTitle?: string;
      sharedWith?: Array<string>;
      sharedAudience?: Array<"link" | "space">;
      deployed?: boolean;
      source?: {
        repo?: string;
        branch?: string;
        tokenHandle?: string;
        folderId?: string;
        fileId?: string;
        path?: string;
        root?: string;
      };
      lastDeploy?: {
        deploymentId: string;
        siteId: string;
        env: "staging" | "preview" | "production";
        state: "queued" | "building" | "ready" | "failed" | "stopped";
        url?: string;
        branch?: string;
        commit?: string;
        message?: string;
        at: number;
        by?: string;
        note?: string;
        problem?: string;
        fix?: "set_env" | "add_postgres" | "add_redis" | "retry" | "set_start" | "set_port" | "open_logs" | "connect_repo" | "free_space" | "more_memory";
        current?: boolean;
        finishedAt?: number;
        steps?: Array<{
            key: "fetch" | "build" | "start" | "check";
            state: "waiting" | "running" | "ok" | "failed" | "skipped";
            ms?: number;
            startedAt?: number;
          }>;
      };
      limits?: {
        cpus: number;
        memoryMb: number;
        diskMb?: number;
      };
      addons?: Array<{
          kind: "postgres" | "redis";
          state: "starting" | "ready" | "failed";
          envName: string;
          detail?: string;
        }>;
      autoDeploy?: boolean;
      passwordSet?: boolean;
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
    "cursor": "example",
    "folderId": "fld_a1b2c3",
    "kind": "site",
    "limit": 1,
    "section": "personal"
  },
  "output": {
    "next": "example",
    "sites": [
      {
        "access": "public",
        "addons": [
          {
            "detail": "example",
            "envName": "DATABASE_URL",
            "kind": "postgres",
            "state": "starting"
          }
        ],
        "autoDeploy": true,
        "blocked": true,
        "chatId": "example",
        "chatTitle": "example",
        "computerId": "cmt_a1b2c3",
        "deployed": true,
        "folderId": "fld_a1b2c3",
        "kind": "site",
        "lastDeploy": {
          "at": 1760000000000,
          "branch": "example",
          "by": "example",
          "commit": "example",
          "current": true,
          "deploymentId": "dpl_a1b2c3",
          "env": "staging",
          "finishedAt": 1760000000000,
          "fix": "set_env",
          "message": "example",
          "note": "example",
          "problem": "example",
          "siteId": "sit_a1b2c3",
          "state": "queued",
          "steps": [
            {
              "key": "fetch",
              "ms": 1,
              "startedAt": 1760000000000,
              "state": "waiting"
            }
          ],
          "url": "example"
        },
        "limits": {
          "cpus": 1,
          "diskMb": 1,
          "memoryMb": 1
        },
        "live": true,
        "name": "example",
        "owner": "example",
        "passwordSet": true,
        "port": 1,
        "productionUrl": "example",
        "repoFolderId": "fld_a1b2c3",
        "service": "example",
        "serviceSlug": "example",
        "sharedAudience": [
          "link"
        ],
        "sharedWith": [
          "example"
        ],
        "siteId": "sit_a1b2c3",
        "slug": "example",
        "source": {
          "branch": "example",
          "fileId": "fil_a1b2c3",
          "folderId": "fld_a1b2c3",
          "path": "example",
          "repo": "example",
          "root": "example",
          "tokenHandle": "#Dana_Lawmatics"
        },
        "stagingUrl": "example",
        "state": "queued",
        "thumb": "example",
        "updatedAt": 1760000000000,
        "url": "example"
      }
    ],
    "total": 1
  }
}
```
