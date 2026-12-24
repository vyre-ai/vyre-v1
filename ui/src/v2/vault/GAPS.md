# Vault: what the product cannot answer yet

The page never receives a secret's value and never draws one. Everything below is about names, hosts, rules, limits and last use. `live.ts` answers what 1.0 can. Each gap answers from the sample, or says "is not available yet" and changes nothing.

## Mapped today

| Surface need | Capability |
|---|---|
| The items (name, kind, folder, scope, field names, rotation, last use) | `vault.items.list` |
| AI accounts with usage and the agents using them | `providers.list` |
| Which items are due for a change | `vault.health` |
| Who an item is shared with | `access.shares_of` |
| Share and stop sharing, at Use level | `vault.share`, `vault.unshare` |
| People and agents to add | `access.principals.list` |
| Add a pasted AI key or a local model address | `providers.add` |
| Add a login or an .env | `vault.folders.list`, `vault.item.put` |
| Make a password | `vault.item.put { generate: { length, symbols } }`: the server makes and seals it; the page never sees it |

## Gaps

| Query or action | Shape needed | Owner |
|---|---|---|
| Allowed hosts, paths and methods on an item (shown as "POST or GET /v1/messages" and "Only reaches api.anthropic.com") | `allowedHosts`, `allowedPaths`, `allowedMethods` on `vault.items.list` rows. They exist on branch `v2-secrets` only; `live.ts` already reads them and leaves the lines out when they are absent | vault (`v2-secrets`) |
| The masked hint of a key (`sk_live_••••58fd`) | `hint: string` made by the server (prefix and last four of a value it holds, never more) on a row | vault |
| What an item is used by (a site, a project, a goal), for the groups "runs the website" and "Demo calls" | `uses: { id, name, kind }[]` on a row, from the places that name its handle | vault with projects and sites |
| Groups by what uses it | derived from `uses`; today the page groups by Shared, AI accounts and Only yours | vault |
| An app's learned record link (`learn`) and its check line ("Every send is checked against Do not contact: 412 people") | `learn: id` and `check: { line, open }` on a row | agents (learned apps) |
| Not-a-secret items (a contact address, an analytics id) | kind `plain` with a `value` the server marks public; the page draws a `value` only for this kind | vault |
| Per-agent rights on a login's site (none, read, act) and where it works (its own browser or your Chrome) | `vault.site_rights.list` and `vault.site_rights.set { itemId, agent, right, place }`. `vault.site_rules` today is the extension's never-fill list, a different thing | browser |
| `vault.renew` (ask for a new key before it expires) | `{ itemId }` that raises a request to whoever owns the key | vault-requests |
| Company card with a monthly limit for each agent | `vault.card.get` returning `{ last, limits: { agent, limit, used }[] }` and `vault.card.limit.set { agent, limit }` | vault (cards) |
| `vault.export` from this page | `vault.items.export_mine` answers a pull link; the page needs a delivery it can say in words (a file on the desktop), held at the `secret_export` Gate | vault, gate |
| Names of the people an item is shared with | `access.shares_of` gives ids; the page uses the principal list for names, so a person outside it shows nothing | access |
| The count in an AI account's gauge (`pct`) | `providers.list` has `costCents` and `capCents`; a subscription has a session or week share that the row does not carry | vault (providers) |
| Live refresh (`watch`) | a subscription on `vault.item_updated`, `vault.item_created`, `provider.added` | host |

## Live maps (`export const maps`), one capability for each name

Reads: `vault.items` (vault.items.list), `vault.providers` (providers.list), `vault.health`, `vault.people` (access.principals.list, once for people and once for agents), `vault.shares` (access.shares_of, one small read for each item whose row does not say who), `vault.folder` (vault.folders.list).
Actions: `vault.grant` (vault.share), `vault.revoke` (vault.unshare), `vault.add.ai` (providers.add), `vault.add.login` and `vault.add.env` (vault.item.put, in the person's folder; the whole paste is one secret field).
Not mapped, so refused with "not available yet": `vault.renew`, `vault.limit`, `vault.site`, `vault.export`, `vault.discard`; and the reads `vault.groups`, `vault.card`, `vault.others` answer null.
Generate one: the login is saved with `generate: { length: 20, symbols: true }` on `vault.item.put`, so the server makes and seals the password and the answer carries only the item's metadata. This needs the server change on `v2-secrets-2`; until it is merged a save with Generate on is refused by the server.
