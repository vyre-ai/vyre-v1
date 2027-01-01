# forum.make_job

Make a post into a job

| | |
|---|---|
| Module | forum |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | member |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/forum/make_job |
| MCP tool | none |
| CLI | none |
| Emits | forum.reacted |

## Input

```ts
type In = {
  postId: string;
  agentId?: string;
  checkerAgentId?: string;
};
```

## Output

```ts
type Out = {
  job: {
    taskId: string;
    title: string;
    state: string;
    assigned: {
      kind: string;
      id: string;
    };
    checker?: {
      kind: string;
      id: string;
    };
  };
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input
- validation.not_found
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "agentId": "agt_a1b2c3",
    "checkerAgentId": "agt_a1b2c3",
    "postId": "pst_a1b2c3"
  },
  "output": {
    "job": {
      "assigned": {
        "id": "example",
        "kind": "example"
      },
      "checker": {
        "id": "example",
        "kind": "example"
      },
      "state": "example",
      "taskId": "tsk_a1b2c3",
      "title": "example"
    }
  }
}
```
