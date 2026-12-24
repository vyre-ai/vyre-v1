# mcp.script.run

Do many steps in one go: a short JavaScript body that calls tools with `await tool(name, input)` and returns only the answer. Each call is checked like a single one. Use it to loop over, filter or join many records

| | |
|---|---|
| Module | mcp |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | edit |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/mcp/script/run |
| MCP tool | run_script (meta) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  script?: string;
  resume?: string;
};
```

## Output

```ts
type Out = {
  result: unknown;
  steps: number;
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
    "resume": "example",
    "script": "example"
  },
  "output": {
    "result": {},
    "steps": 1
  }
}
```
