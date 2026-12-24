# forum.reacted

A reaction on a Forum post changed

| | |
|---|---|
| Module | forum |
| Schema version | 1 |
| Subject | entity at /postId |
| Visibility | space |
| Label | none |
| Replay | pure |
| Automation trigger | no |
| Notification | none |
| Retention | default |

## Payload

```ts
type Payload = {
  postId: string;
  rootId: string;
  projectId?: string;
};
```
