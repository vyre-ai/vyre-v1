# network.local_service_added

A Space admin allowed a service on this server's own computer or network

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
  label?: string;
};
```
