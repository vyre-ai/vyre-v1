# connectors.for_service

Find the connector for a service named in words (Fathom, Slack), the fields it needs, and whether the caller already has it connected

| | |
|---|---|
| Module | connectors |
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
| HTTP | POST /v1/connectors/for_service |
| MCP tool | connectors_for_service (engineer, deferred) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  service: string;
};
```

## Output

```ts
type Out = {
  found: boolean;
  connector?: {
    key: string;
    revision: string;
    title: string;
    scope: "person" | "space";
    mode: "api" | "mcp" | "dwd" | "oauth_app" | "webhook_only";
    fields: Array<{
        name: string;
        label: string;
        optional: boolean;
      }>;
    choice?: {
      name: string;
      label: string;
      options: Array<{
          value: string;
          label: string;
          connector: string;
          hosts: Array<string>;
          revision: string;
        }>;
    };
    site?: string;
    builtin: boolean;
    addedBy?: string;
    host?: string;
    hosts: Array<string>;
    checks: boolean;
    untested?: boolean;
  };
  connection?: {
    connectionId: string;
    owner: "mine" | "space";
    state: "pending" | "active" | "paused" | "needs_reconnect" | "failing";
  };
  near?: Array<string>;
  older?: string;
};
```

## Errors

- internal.not_implemented
- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input

## Example

```json
{
  "name": "example",
  "input": {
    "service": "Fathom"
  },
  "output": {
    "connection": {
      "connectionId": "con_a1b2c3",
      "owner": "mine",
      "state": "pending"
    },
    "connector": {
      "addedBy": "example",
      "builtin": true,
      "checks": true,
      "choice": {
        "label": "example",
        "name": "example",
        "options": [
          {
            "connector": "hubspot",
            "hosts": [
              "example"
            ],
            "label": "example",
            "revision": "example",
            "value": "example"
          }
        ]
      },
      "fields": [
        {
          "label": "example",
          "name": "example",
          "optional": true
        }
      ],
      "host": "example",
      "hosts": [
        "example"
      ],
      "key": "hubspot",
      "mode": "api",
      "revision": "example",
      "scope": "person",
      "site": "example",
      "title": "example",
      "untested": true
    },
    "found": true,
    "near": [
      "example"
    ],
    "older": "example"
  }
}
```
