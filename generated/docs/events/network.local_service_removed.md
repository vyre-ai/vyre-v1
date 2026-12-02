# network.local_service_removed

A Space admin took a service on this server away again

| | |
|---|---|
| Module | network |
| Schema version | 1 |
| Subject | entity at /serviceId |
| Visibility | space |
| Label | none |
| Replay | pure |
| Automation trigger | no |
| Notification | none |
| Retention | default |

## Payload

```ts
type Payload = {
  serviceId: string;
  address: string;
};
```
