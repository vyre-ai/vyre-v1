# plugins.install

Install a plugin from a marketplace into the whole Space (admin) or into one agent: its skills, commands, sub-agents, hooks and MCP servers become available

| | |
|---|---|
| Module | agents |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | agents.manage |
| Grant level | manage |
| Risk | high |
| Resource | space |
| Gate | authority (code) when gate.by_actor(input) |
| Idempotency | key |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/plugins/install |
| MCP tool | plugins_install (agents) |
| CLI | none |
| Emits | plugin.installed |

## Input

```ts
type In = {
  marketplaceId?: string;
  marketplace?: string;
  plugin: string;
  scope: "space" | "agent";
  agentId?: string;
  config?: Record<string, string>;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  plugin: {
    pluginId: string;
    name: string;
    marketplace: string;
    marketplaceId: string;
    scope: "space" | "agent";
    agentId?: string;
    version?: string;
    description?: string;
    enabled: boolean;
    parts: {
      skills: Array<string>;
      commands: Array<string>;
      agents: Array<string>;
      hooks: number;
      mcpServers: Array<string>;
    };
    userConfig: Array<{
        key: string;
        type: string;
        title: string;
        description: string;
        required: boolean;
        sensitive: boolean;
      }>;
    config: Record<string, string>;
    configured: boolean;
    warnings: Array<string>;
    installedAt: number;
  };
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- provider.unavailable
- validation.bad_input
- validation.duplicate
- validation.not_found
- validation.precondition_failed
- validation.too_large

## Example

```json
{
  "name": "example",
  "input": {
    "agentId": "agt_a1b2c3",
    "config": {},
    "idempotencyKey": "idem_1",
    "marketplace": "example",
    "marketplaceId": "mkt_a1b2c3",
    "plugin": "deploy-tools",
    "scope": "space"
  },
  "output": {
    "plugin": {
      "agentId": "agt_a1b2c3",
      "config": {},
      "configured": true,
      "description": "example",
      "enabled": true,
      "installedAt": 1760000000000,
      "marketplace": "example",
      "marketplaceId": "mkt_a1b2c3",
      "name": "deploy-tools",
      "parts": {
        "agents": [
          "example"
        ],
        "commands": [
          "example"
        ],
        "hooks": 1,
        "mcpServers": [
          "example"
        ],
        "skills": [
          "example"
        ]
      },
      "pluginId": "plg_a1b2c3",
      "scope": "space",
      "userConfig": [
        {
          "description": "example",
          "key": "example",
          "required": true,
          "sensitive": true,
          "title": "example",
          "type": "example"
        }
      ],
      "version": "example",
      "warnings": [
        "example"
      ]
    }
  }
}
```
