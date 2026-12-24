# memory.graph_export

Export a graph as a file; personal layers are never included

| | |
|---|---|
| Module | memory |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | edit |
| Risk | medium |
| Resource | space |
| Gate | authority (access) when gate.by_actor(input) |
| Idempotency | natural |
| Offline | online |
| Audit | sensitive |
| Team Space only | no |
| HTTP | POST /v1/memory/graph_export |
| MCP tool | memory_graph_export (memory) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  scope: "agent" | "space";
  agentId?: string;
  asOf?: number;
  kinds?: Array<string>;
  layers?: Array<"person" | "agent" | "project" | "space">;
  focus?: string;
  hops?: number;
};
```

## Output

```ts
type Out = {
  fileId: string;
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
    "agentId": "agt_a1b2c3",
    "asOf": 1760000000000,
    "focus": "example",
    "hops": 1,
    "kinds": [
      "example"
    ],
    "layers": [
      "person"
    ],
    "scope": "agent"
  },
  "output": {
    "fileId": "fil_a1b2c3"
  }
}
```
