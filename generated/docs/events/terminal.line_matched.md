# terminal.line_matched

A line the agent waited for appeared in a running command (terminal.run with untilLine). Names the terminal and the Run only: never the line or any output

| | |
|---|---|
| Module | terminal |
| Schema version | 1 |
| Subject | terminal at /terminalId |
| Visibility | participants |
| Label | none |
| Replay | pure |
| Automation trigger | no |
| Notification | none |
| Retention | logs |

## Payload

```ts
type Payload = {
  terminalId: string;
  runId: string;
  matched?: boolean;
  summary?: string;
};
```
