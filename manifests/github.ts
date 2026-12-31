// github (lane L5): GitHub connector. A GitHub App per Space for repo access and webhooks (OAuth only for sign in).
// Pull requests and issues are synced record types; the connector contributes github.* capabilities. Repo mounts and
// clones belong to `mounts` and `git`; this module only mints the installation token handle they use.
// ARCHITECTURE 8 table and 8.5, spec 3.4 flow 5, 2.10.
// The 'github' connector authenticates as a GitHub App (JWT, then 1 hour installation tokens); 'github_signin' is the
// App's OAuth user flow used for Sign in with GitHub. Installation tokens are minted by github.installation_token.
// DECISION: github.installation_token never returns the token. It returns a filler handle, expiry only; git injects the
// token through the vault filler and it is never written to config.
// DECISION: merging into a protected branch declares the Gate act 'push_protected'; other writes to GitHub use 'post'.
// DECISION: "Ask author agent to fix" repeats at most 3 times per pull request (loop max 3), then answers
// validation.precondition_failed.
// DECISION: events named pull_request.*, issue.*, github.check_completed, repo.pushed are the normalised GitHub events; the raw
// delivery is github.event_received.
import {
  conn,
  defineManifest,
  ev,
  field,
  health,
  outward,
  read,
  rtype,
  screen,
  step,
  t,
  write,
} from "../packages/contracts/src/index.ts";
import type { SyncedTypeDef } from "../packages/contracts/src/index.ts";
import { id, pageIn, pageOut } from "./_common.ts";

const healthOut = { state: t.enm("healthy", "degraded", "down"), detail: t.opt(t.str()), latencyMs: t.opt(t.int()) };
const quiet = (what: string) => ({ act: "none", reason: what });
const repo = t.str({ pattern: "^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$", examples: ["vyre-ai/website"] });
const prRef = { repo, number: t.int({ minimum: 1 }) };
const prState = t.enm("open", "closed", "merged");
const checksState = t.enm("none", "pending", "passing", "failing");
const prRow = t.obj({
  repo,
  number: t.int(),
  title: t.str(),
  state: prState,
  draft: t.bool(),
  author: t.str(),
  branch: t.str(),
  base: t.str(),
  url: t.str(),
  checks: checksState,
  labels: t.arr(t.str()),
  assignees: t.arr(t.str()),
  body: t.opt(t.str()),
  mergedAt: t.opt(t.ts()),
  additions: t.opt(t.int()),
  deletions: t.opt(t.int()),
  changedFiles: t.opt(t.int()),
});
const issueRow = t.obj({
  repo,
  number: t.int(),
  title: t.str(),
  state: t.enm("open", "closed"),
  author: t.str(),
  url: t.str(),
  labels: t.arr(t.str()),
  assignees: t.arr(t.str()),
  body: t.opt(t.str()),
});
const eventName = t.enm(
  "ping",
  "installation",
  "push",
  "pull_request",
  "issues",
  "check_run",
  "workflow_run",
  "workflow_job",
);
const meAction = t.enm("read", "push_branch", "open_pr", "comment", "merge", "push_default");
/** Why a push asks whatever the settings say (lib/git-proxy.ts Reason): a closed list, so the card is worded by Vyre and never by who asks. */
const meReason = t.enm("forced", "jobs", "delete", "tag", "other", "public", "unknown");
const meMode = t.enm("always", "ask", "never");
const mePolicy = t.obj({
  read: meMode,
  push_branch: meMode,
  open_pr: meMode,
  comment: meMode,
  merge: meMode,
  push_default: meMode,
});
const methodEnum = t.enm("merge", "squash", "rebase");

const prSync: SyncedTypeDef = {
  type: "pull_request",
  remote: "pulls",
  fields: [
    { key: "number", remote: "number", dir: "pull" },
    { key: "repo", remote: "base.repo.full_name", dir: "pull" },
    { key: "title", remote: "title", dir: "pull" },
    { key: "state", remote: "state", dir: "pull", transform: "merged_at != null ? 'merged' : state" },
    { key: "draft", remote: "draft", dir: "pull" },
    { key: "author", remote: "user.login", dir: "pull" },
    { key: "branch", remote: "head.ref", dir: "pull" },
    { key: "base", remote: "base.ref", dir: "pull" },
    { key: "url", remote: "html_url", dir: "pull" },
    { key: "labels", remote: "labels", dir: "both", transform: "labels.map(l => l.name)" },
    { key: "assignees", remote: "assignees", dir: "both", transform: "assignees.map(a => a.login)" },
    { key: "body", remote: "body", dir: "pull" },
    { key: "merged_at", remote: "merged_at", dir: "pull" },
    { key: "additions", remote: "additions", dir: "pull" },
    { key: "deletions", remote: "deletions", dir: "pull" },
    { key: "changed_files", remote: "changed_files", dir: "pull" },
    { key: "checks", remote: "check_suites", dir: "pull" },
  ],
  match: ["repo", "number"],
  createAtSource: false,
  deletes: "off",
  conflict: "newest",
  polling: { activeSec: 120, idleSec: 900, dormantSec: 3600 },
  nightlyReconcile: true,
};
const issueSync: SyncedTypeDef = {
  type: "issue",
  remote: "issues",
  fields: [
    { key: "number", remote: "number", dir: "pull" },
    { key: "repo", remote: "repository.full_name", dir: "pull" },
    { key: "title", remote: "title", dir: "pull" },
    { key: "state", remote: "state", dir: "pull" },
    { key: "author", remote: "user.login", dir: "pull" },
    { key: "url", remote: "html_url", dir: "pull" },
    { key: "labels", remote: "labels", dir: "both", transform: "labels.map(l => l.name)" },
    { key: "assignees", remote: "assignees", dir: "both", transform: "assignees.map(a => a.login)" },
    { key: "body", remote: "body", dir: "pull" },
  ],
  match: ["repo", "number"],
  createAtSource: false,
  deletes: "off",
  conflict: "newest",
  polling: { activeSec: 120, idleSec: 900, dormantSec: 3600 },
  nightlyReconcile: true,
};

const capabilities = [
  // ---- the GitHub App (Console > Integrations)
  write("github.app.create_manifest", "Start the GitHub App manifest flow that creates the app in the organisation", {
    in: { org: t.str(), name: t.opt(t.str()) },
    out: { manifest: t.rec(), postUrl: t.str(), state: t.str() },
    perm: "connectors.manage",
    risk: "high",
    audit: "always",
    tool: "engineer",
  }),
  write(
    "github.app.complete",
    "Finish the manifest flow: exchange the code, store the app key in the Vault and return the install link",
    {
      gate: { act: "authority", scope: "keys", when: "gate.by_actor(input)" },
      in: { code: t.str(), state: t.str() },
      out: { appId: t.int(), slug: t.str(), installUrl: t.str() },
      perm: "connectors.manage",
      risk: "high",
      emits: ["github.app_created"],
      idem: "key",
      audit: "always",
      tool: "engineer",
      errors: ["provider.auth_failed", "validation.precondition_failed"],
    },
  ),
  read("github.app.get", "Read the GitHub App (id, permissions, subscribed events)", {
    in: {},
    out: { id: t.int(), slug: t.str(), name: t.str(), permissions: t.rec(t.str()), events: t.arr(t.str()) },
    perm: "connectors.manage",
    tool: "engineer",
  }),
  read("github.installations.list", "List installations of the App", {
    in: {},
    out: {
      installations: t.arr(t.obj({ id: t.int(), account: t.str(), repositorySelection: t.enm("all", "selected") })),
    },
    perm: "connectors.manage",
    tool: "engineer",
  }),
  read("github.repos.list", "List repositories the App can reach", {
    in: { installationId: t.opt(t.int()), query: t.opt(t.str()), ...pageIn },
    out: { repos: t.arr(t.obj({ repo, private: t.bool(), defaultBranch: t.str(), url: t.str() })), ...pageOut },
    tool: "records",
    deferred: true,
  }),
  read("github.repo.get", "Read one repository", {
    in: { repo },
    out: { repo, private: t.bool(), defaultBranch: t.str(), url: t.str(), description: t.opt(t.str()) },
    tool: "records",
    deferred: true,
  }),
  read("github.branches.list", "List branches of a repository (branch picker)", {
    in: { repo, ...pageIn },
    out: { branches: t.arr(t.obj({ name: t.str(), sha: t.str(), protected: t.bool() })), ...pageOut },
    tool: "records",
    deferred: true,
  }),
  read(
    "github.installation_token",
    "Mint a short-lived installation token for git over HTTPS and return a filler handle, never the token",
    {
      in: { repo: t.opt(repo), installationId: t.opt(t.int()) },
      out: { handle: id.handle, expiresAt: t.ts() },
      risk: "high",
      audit: "always",
    },
  ),
  read("github.health", "Health probe: GET /app", { in: {}, out: healthOut }),
  // ---- pull requests
  read(
    "github.pull_request.get",
    "Read a pull request live from GitHub. A person with a connected GitHub is read as them: their policy for reading and the repositories they reach apply, and consumer (such as linked.prs) shows in Used by",
    {
      in: { ...prRef, consumer: t.opt(t.str({ pattern: "^[a-z][a-z0-9_.:-]{1,60}$", examples: ["linked.prs"] })) },
      out: { pullRequest: prRow },
      tool: "records",
      deferred: true,
    },
  ),
  read("github.pull_request.list_files", "Changed files of a pull request (the Changes tab)", {
    in: { ...prRef, ...pageIn },
    out: {
      files: t.arr(
        t.obj({ path: t.str(), status: t.str(), additions: t.int(), deletions: t.int(), patch: t.opt(t.str()) }),
      ),
      ...pageOut,
    },
    tool: "records",
    deferred: true,
  }),
  read("github.pull_request.diff", "Unified diff of a pull request (opens as a diff tab)", {
    in: prRef,
    out: { diff: t.str() },
    tool: "records",
    deferred: true,
  }),
  read("github.pull_request.checks", "Check runs of a pull request", {
    in: prRef,
    out: {
      state: checksState,
      runs: t.arr(t.obj({ name: t.str(), status: t.str(), conclusion: t.opt(t.str()), url: t.opt(t.str()) })),
    },
    tool: "records",
    deferred: true,
  }),
  outward("github.pull_request.create", "Open a pull request", {
    in: { repo, head: t.str(), base: t.str(), title: t.str(), body: t.opt(t.str()), draft: t.opt(t.bool()) },
    out: { pullRequest: prRow },
    gate: "post",
    tool: "records",
    deferred: true,
  }),
  outward("github.pull_request.update", "Change the title, body, labels, assignees or base of a pull request", {
    in: {
      ...prRef,
      title: t.opt(t.str()),
      body: t.opt(t.str()),
      labels: t.opt(t.arr(t.str())),
      assignees: t.opt(t.arr(t.str())),
      base: t.opt(t.str()),
    },
    out: { pullRequest: prRow },
    gate: "post",
    tool: "records",
    deferred: true,
  }),
  outward("github.pull_request.comment", "Comment on a pull request", {
    in: { ...prRef, body: t.str() },
    out: { commentId: t.int() },
    gate: "post",
    tool: "records",
    deferred: true,
  }),
  outward("github.pull_request.request_review", "Request a review", {
    in: { ...prRef, reviewers: t.arr(t.str(), { minItems: 1 }) },
    out: { requested: t.bool() },
    gate: "post",
    tool: "records",
    deferred: true,
  }),
  outward("github.pull_request.merge", "Merge a pull request (protected branches go through the Gate)", {
    in: { ...prRef, method: methodEnum },
    out: { merged: t.bool(), sha: t.opt(t.str()) },
    gate: "push_protected",
    tool: "records",
    deferred: true,
    errors: ["validation.precondition_failed"],
  }),
  outward("github.pull_request.close", "Close a pull request without merging", {
    in: prRef,
    out: { closed: t.bool() },
    gate: "post",
    tool: "records",
    deferred: true,
  }),
  outward("github.pull_request.rerun_checks", "Re-run failed checks", {
    in: prRef,
    out: { requested: t.bool() },
    gate: quiet("Asks GitHub to run checks again on the same commit; nobody is notified"),
    tool: "records",
    deferred: true,
  }),
  write(
    "github.pull_request.ask_author_fix",
    "Ask the author agent to fix a failing check: creates a task (at most 3 rounds per pull request)",
    {
      in: { recordId: id.record, checkName: t.opt(t.str()) },
      out: { taskId: id.task, attempt: t.int({ minimum: 1, maximum: 3 }) },
      on: ["record", "/recordId"],
      perm: "records.edit",
      emits: ["github.fix_requested"],
      idem: "key",
      tool: "records",
      errors: ["validation.precondition_failed"],
    },
  ),
  // ---- issues
  read("github.issue.get", "Read an issue live from GitHub", {
    in: { repo, number: t.int({ minimum: 1 }) },
    out: { issue: issueRow },
    tool: "records",
    deferred: true,
  }),
  outward("github.issue.create", "Open an issue", {
    in: { repo, title: t.str(), body: t.opt(t.str()), labels: t.opt(t.arr(t.str())), assignees: t.opt(t.arr(t.str())) },
    out: { issue: issueRow },
    gate: "post",
    tool: "records",
    deferred: true,
  }),
  outward("github.issue.update", "Change the title, body, labels or assignees of an issue", {
    in: {
      repo,
      number: t.int({ minimum: 1 }),
      title: t.opt(t.str()),
      body: t.opt(t.str()),
      labels: t.opt(t.arr(t.str())),
      assignees: t.opt(t.arr(t.str())),
    },
    out: { issue: issueRow },
    gate: "post",
    tool: "records",
    deferred: true,
  }),
  outward("github.issue.comment", "Comment on an issue", {
    in: { repo, number: t.int({ minimum: 1 }), body: t.str() },
    out: { commentId: t.int() },
    gate: "post",
    tool: "records",
    deferred: true,
  }),
  outward("github.issue.close", "Close an issue", {
    in: { repo, number: t.int({ minimum: 1 }) },
    out: { closed: t.bool() },
    gate: "post",
    tool: "records",
    deferred: true,
  }),
  write(
    "github.issue.assign_agent",
    "Assign an issue to an agent: creates a task whose result lands as a linked changeset",
    {
      in: { recordId: id.record, agentId: id.agent },
      out: { taskId: id.task },
      on: ["record", "/recordId"],
      perm: "records.edit",
      emits: ["github.issue_assigned"],
      idem: "key",
      tool: "records",
    },
  ),
  // ---- a person's own GitHub and the one token broker
  write(
    "github.me.connect",
    "Start connecting my own GitHub: the address to send me to (the Space's own GitHub app when an admin set one up, else the default Vyre app), with PKCE. The refresh token ends up in my own Vault (Mine)",
    {
      in: {
        return: t.opt(
          t.str({
            maxLength: 400,
            description:
              "Where to send the browser after GitHub, with the code in the address fragment: this Space's own address or a loopback one",
          }),
        ),
      },
      out: { authUrl: t.str(), state: t.str(), source: t.enm("space", "vyre") },
      level: "use",
      audit: "always",
      errors: ["permission.no_grant", "internal.unavailable"],
    },
  ),
  write(
    "github.me.complete",
    "Finish connecting my GitHub: GitHub sent me back with a code; trade it, learn who I am on GitHub and keep the refresh token in my Vault",
    {
      gate: { act: "authority", scope: "keys", when: "gate.by_actor(input)" },
      in: { code: t.str(), state: t.str() },
      out: { login: t.str(), source: t.enm("space", "vyre") },
      level: "use",
      emits: ["github.me_connected"],
      audit: "always",
      errors: ["validation.bad_input", "provider.auth_failed"],
    },
  ),
  read("github.me.status", "Is my GitHub connected, as whom, through which app, and does it need connecting again", {
    in: {},
    out: {
      connected: t.bool(),
      login: t.opt(t.str()),
      source: t.opt(t.enm("space", "vyre")),
      connectedAt: t.opt(t.ts()),
      needsReconnect: t.bool(),
      own: t.opt(t.str({ description: "The GitHub account git on my own computer is signed in to, when I said it may be used and none is connected" })),
    },
  }),
  read(
    "github.me.own.get",
    "Can the GitHub sign-in my own computer already has be used here, and did I say yes to it? With look: whose account it is, read now",
    {
      in: { look: t.opt(t.bool()) },
      out: {
        available: t.bool(),
        on: t.bool(),
        login: t.opt(t.str()),
        found: t.opt(t.str()),
        why: t.opt(t.enm("other", "none", "unread", "changed")),
      },
      errors: ["permission.no_grant"],
    },
  ),
  write(
    "github.me.own.set",
    "Let git in my chats use the GitHub sign-in my own computer already has, for the account I saw; without a login: stop using it",
    {
      gate: { act: "authority", scope: "keys", when: "gate.by_actor(input)" },
      in: { login: t.opt(t.str({ pattern: "^[A-Za-z0-9_-]{1,64}$" })) },
      out: { on: t.bool(), login: t.opt(t.str()) },
      level: "use",
      audit: "always",
      idem: "natural",
      errors: ["permission.no_grant", "validation.precondition_failed"],
    },
  ),
  write(
    "github.me.disconnect",
    "Disconnect my GitHub: revoke it, delete the refresh token from my Vault and forget approvals",
    { in: {}, out: { disconnected: t.bool() }, level: "use", emits: ["github.me_disconnected"], audit: "always" },
  ),
  read(
    "github.me.reach",
    "The repositories and organisations I reach through the app; each organisation says whether the app is installed on all repositories, chosen ones or not at all, and gives the address to install or ask",
    {
      in: {},
      out: {
        login: t.str(),
        orgs: t.arr(t.obj({ login: t.str(), install: t.enm("all", "selected", "none"), url: t.nullable(t.str()) })),
        repos: t.arr(t.obj({ repo, installationId: t.int() })),
      },
      errors: ["validation.precondition_failed", "provider.auth_failed"],
    },
  ),
  read("github.me.policy.get", "What I let each kind of use do on GitHub: Always, Ask me first or Never", {
    in: {},
    out: { policy: mePolicy },
  }),
  write(
    "github.me.policy.set",
    "Change what I let a kind of use do: read, push a branch, open a pull request, comment, merge, push to the default branch",
    {
      gate: { act: "authority", scope: "keys", when: "gate.by_actor(input)" },
      in: {
        policy: t.obj({
          read: t.opt(meMode),
          push_branch: t.opt(meMode),
          open_pr: t.opt(meMode),
          comment: t.opt(meMode),
          merge: t.opt(meMode),
          push_default: t.opt(meMode),
        }),
      },
      out: { policy: mePolicy },
      level: "use",
      audit: "always",
      idem: "natural",
    },
  ),
  outward(
    "github.me.approve",
    "Ask me before something uses my GitHub for this repository and kind of use (the Gate holds it; once I approve, it is good for ten minutes)",
    {
      in: { repo, action: meAction, consumer: t.str(), reasons: t.opt(t.arr(meReason, { maxItems: 7 })) },
      out: { approved: t.bool() },
      gate: "github_approval",
    },
  ),
  write(
    "github.token",
    "The one way to get a GitHub token: for a person (the caller, or an agent on that person's own turn), one repository and one kind of use; short-lived, narrowed to that, returned as a filler handle and never the token. Follows the person's Always, Ask me first or Never",
    {
      in: {
        person: t.opt(t.str()),
        repo,
        action: meAction,
        consumer: t.str({ pattern: "^[a-z][a-z0-9_.:-]{1,60}$", examples: ["crew", "agent.github", "linked.prs"] }),
      },
      out: { handle: id.handle, expiresAt: t.ts(), repo, permissions: t.rec(t.str()) },
      risk: "high",
      audit: "always",
      level: "use",
      errors: ["permission.no_grant", "validation.not_found", "validation.precondition_failed", "provider.auth_failed"],
    },
  ),
  write(
    "github.session_env",
    "For one turn of Claude Code, Codex or Grok: GH_TOKEN and GITHUB_TOKEN as filler handles and a git credential helper, scoped to the owner's repositories the person lets run without asking",
    {
      in: {
        repos: t.arr(repo, { minItems: 1, maxItems: 20 }),
        consumer: t.str({ pattern: "^[a-z][a-z0-9_.:-]{1,60}$" }),
      },
      out: {
        env: t.rec(t.str()),
        gitConfig: t.arr(t.str()),
        repos: t.arr(repo),
        skipped: t.arr(repo),
        expiresAt: t.ts(),
      },
      risk: "high",
      audit: "always",
      level: "use",
      errors: ["permission.no_grant", "validation.not_found", "validation.precondition_failed"],
    },
  ),
  read(
    "github.me.usage",
    "Where my GitHub was last used, by consumer (crew, CI, linked pull requests, agent tools): the Used by list",
    {
      in: {},
      out: { uses: t.arr(t.obj({ consumer: t.str(), repo, action: t.str(), at: t.ts() })) },
    },
  ),
  // ---- runners (the CI module starts one machine per job)
  write(
    "github.runners.jit_config",
    "Make a just-in-time runner for one job: GitHub answers a config the new machine runs with, once. Called by the CI module; the config is never stored",
    {
      gate: { act: "authority", scope: "keys", when: "gate.by_actor(input)" },
      in: {
        repo,
        name: t.str({ pattern: "^[A-Za-z0-9_.-]{1,64}$" }),
        labels: t.arr(t.str(), { minItems: 1, maxItems: 10 }),
        installationId: t.opt(t.int()),
      },
      out: { runnerId: t.int(), jitConfig: t.str() },
      risk: "high",
      audit: "always",
      idem: "key",
      errors: ["provider.auth_failed", "validation.not_found"],
    },
  ),
  write("github.runners.remove", "Take back a runner that never ran a job (its machine failed to start)", {
    in: { repo, runnerId: t.int({ minimum: 1 }) },
    out: { removed: t.bool() },
    audit: "always",
    idem: "natural",
  }),
  read(
    "github.runner_release",
    "The files of a release of the Actions runner with the checksum GitHub lists for each (public); the CI module checks its pinned checksum against it before any machine starts",
    {
      in: { version: t.str({ pattern: "^\\d+\\.\\d+\\.\\d+$", examples: ["2.338.2"] }) },
      out: { assets: t.arr(t.obj({ name: t.str(), digest: t.nullable(t.str()) })) },
      errors: ["validation.not_found", "provider.unavailable"],
    },
  ),
  read("github.actions.secrets", "How many Actions secrets a repository holds; null when GitHub would not say", {
    in: { repo },
    out: { count: t.nullable(t.int({ minimum: 0 })) },
  }),
  // ---- webhook intake
  write(
    "github.receive_webhook",
    "Record a verified GitHub delivery after dedupe; normalise push, pull request, issue, check and workflow events",
    {
      in: {
        deliveryId: t.str(),
        event: eventName,
        action: t.opt(t.str()),
        repo: t.opt(repo),
        installationId: t.opt(t.int()),
        number: t.opt(t.int()),
        sha: t.opt(t.str()),
        branch: t.opt(t.str()),
        conclusion: t.opt(t.str()),
        name: t.opt(t.str()),
        jobId: t.opt(t.int()),
        runId: t.opt(t.int()),
        labels: t.opt(t.arr(t.str(), { maxItems: 20 })),
        runnerName: t.opt(t.str()),
      },
      out: { accepted: t.bool() },
      emits: [
        "github.event_received",
        "repo.pushed",
        "pull_request.opened",
        "pull_request.merged",
        "pull_request.closed",
        "issue.opened",
        "github.check_completed",
        "workflow.completed",
        "workflow_job.queued",
        "workflow_job.completed",
      ],
      idem: "natural",
      offline: "online",
    },
  ),
];

const rn = { repo, number: t.int() };

export default defineManifest({
  id: "github",
  title: "GitHub",
  kind: "connector",
  owner: "L5",
  recordTypes: [
    rtype(
      "pull_request",
      "Pull request",
      "Pull requests",
      "git-pull-request",
      [
        field("title", "text", "Title", { required: true }),
        field("number", "number", "Number"),
        field("repo", "text", "Repository"),
        field("state", "status", "State", {
          default: "open",
          options: {
            stages: [
              { key: "open", title: "Open" },
              { key: "closed", title: "Closed" },
              { key: "merged", title: "Merged" },
            ],
          },
        }),
        field("draft", "checkbox", "Draft"),
        field("author", "text", "Author"),
        field("author_agent", "text", "Author agent"),
        field("branch", "text", "Branch"),
        field("base", "text", "Base"),
        field("url", "url", "Link"),
        field("labels", "multichoice", "Labels"),
        field("assignees", "text", "Assignees"),
        field("checks", "choice", "Checks", {
          default: "none",
          options: {
            choices: [
              { key: "none", title: "None" },
              { key: "pending", title: "Pending" },
              { key: "passing", title: "Passing" },
              { key: "failing", title: "Failing" },
            ],
          },
        }),
        field("body", "longtext", "Description"),
        field("merged_at", "datetime", "Merged"),
        field("additions", "number", "Lines added"),
        field("deletions", "number", "Lines removed"),
        field("changed_files", "number", "Files changed"),
        field("preview_site", "text", "Preview site"),
      ],
      { statusField: "state", group: "Code", summaryField: "repo" },
    ),
    rtype(
      "issue",
      "Issue",
      "Issues",
      "circle-dot",
      [
        field("title", "text", "Title", { required: true }),
        field("number", "number", "Number"),
        field("repo", "text", "Repository"),
        field("state", "status", "State", {
          default: "open",
          options: {
            stages: [
              { key: "open", title: "Open" },
              { key: "closed", title: "Closed" },
            ],
          },
        }),
        field("author", "text", "Author"),
        field("url", "url", "Link"),
        field("labels", "multichoice", "Labels"),
        field("assignees", "text", "Assignees"),
        field("body", "longtext", "Description"),
        field("assigned_task", "text", "Agent task"),
      ],
      { statusField: "state", group: "Code", summaryField: "repo" },
    ),
  ],
  events: [
    ev("github.app_created", "The GitHub App was created and its key stored", {
      p: { appId: t.int(), slug: t.str() },
      subject: ["entity", "/slug"],
    }),
    ev("github.event_received", "A verified GitHub delivery arrived", {
      p: { deliveryId: t.str(), event: eventName, action: t.opt(t.str()), repo: t.opt(repo) },
      subject: ["entity", "/deliveryId"],
    }),
    ev("github.fix_requested", "The author agent was asked to fix a failing check", {
      p: { recordId: id.record, taskId: id.task, attempt: t.int() },
      subject: ["record", "/recordId"],
      label: "subject",
    }),
    ev("github.issue_assigned", "An issue was assigned to an agent", {
      p: { recordId: id.record, taskId: id.task, agentId: id.agent },
      subject: ["record", "/recordId"],
      label: "subject",
    }),
    ev("repo.pushed", "Commits were pushed to a branch", {
      p: { ...rn, branch: t.str(), sha: t.str() },
      subject: ["entity", "/repo"],
      trigger: { title: "Code is pushed", fields: ["/repo", "/branch"] },
    }),
    ev("pull_request.opened", "A pull request was opened", {
      p: { ...rn, recordId: t.opt(id.record), author: t.str() },
      subject: ["entity", "/repo"],
      trigger: { title: "A pull request is opened", fields: ["/repo"] },
    }),
    ev("pull_request.merged", "A pull request was merged", {
      p: { ...rn, recordId: t.opt(id.record) },
      subject: ["entity", "/repo"],
    }),
    ev("pull_request.closed", "A pull request was closed without merging", {
      p: { ...rn, recordId: t.opt(id.record) },
      subject: ["entity", "/repo"],
    }),
    ev("issue.opened", "An issue was opened", {
      p: { ...rn, recordId: t.opt(id.record), author: t.str() },
      subject: ["entity", "/repo"],
      trigger: { title: "An issue is opened", fields: ["/repo"] },
    }),
    ev("github.check_completed", "A check run finished", {
      p: {
        repo,
        sha: t.str(),
        name: t.str(),
        conclusion: t.enm("success", "failure", "neutral", "cancelled", "timed_out", "action_required"),
        number: t.opt(t.int()),
      },
      subject: ["entity", "/repo"],
      trigger: { title: "A CI check finishes", fields: ["/repo", "/name", "/conclusion"] },
    }),
    ev("workflow.completed", "A workflow run finished", {
      p: { repo, name: t.str(), conclusion: t.str(), sha: t.str() },
      subject: ["entity", "/repo"],
    }),
    ev("github.me_connected", "A person connected their own GitHub", {
      p: { person: t.str(), login: t.str(), source: t.enm("space", "vyre") },
      subject: ["entity", "/person"],
      retention: "audit",
    }),
    ev("github.me_disconnected", "A person disconnected their GitHub", {
      p: { person: t.str(), login: t.str() },
      subject: ["entity", "/person"],
      retention: "audit",
    }),
    ev(
      "workflow_job.queued",
      "A workflow job is waiting for a runner; fork says whether its run came from another repository (unknown counts as a fork)",
      {
        p: {
          repo,
          jobId: t.int(),
          runId: t.int(),
          name: t.str(),
          labels: t.arr(t.str()),
          fork: t.enm("no", "yes", "unknown"),
        },
        subject: ["entity", "/repo"],
      },
    ),
    ev("workflow_job.completed", "A workflow job finished, on any runner", {
      p: {
        repo,
        jobId: t.int(),
        runId: t.int(),
        name: t.str(),
        labels: t.arr(t.str()),
        conclusion: t.str(),
        runnerName: t.opt(t.str()),
      },
      subject: ["entity", "/repo"],
    }),
  ],
  capabilities,
  connectors: [
    conn("github_signin", "GitHub sign-in", {
      mode: "oauth_app",
      scope: "person",
      auth: {
        type: "oauth2",
        authUrl: "https://github.com/login/oauth/authorize",
        tokenUrl: "https://github.com/login/oauth/access_token",
        scopes: ["read:user", "user:email"],
        pkce: true,
      },
      domains: ["api.github.com", "github.com"],
      secrets: [{ name: "GitHub_App_Client_Secret", description: "GitHub App OAuth client secret (sign in)" }],
      actions: [],
      rate: { rps: 2, burst: 5 },
      health: "github.app",
    }),
    conn("github", "GitHub", {
      mode: "api",
      scope: "space",
      auth: {
        type: "github_app",
        appIdSecret: "GitHub_App_Id",
        privateKeySecret: "GitHub_App_Key",
        permissions: {
          contents: "write",
          pull_requests: "write",
          issues: "write",
          checks: "read",
          metadata: "read",
          actions: "read",
          administration: "write",
          secrets: "read",
        },
        installation: "org",
      },
      domains: ["api.github.com", "github.com"],
      secrets: [
        { name: "GitHub_App_Key", description: "GitHub App private key (PEM) used to mint installation tokens" },
        { name: "GitHub_App_Id", description: "GitHub App id" },
        { name: "GitHub_App_Webhook_Secret", description: "Secret that signs /hooks/github" },
      ],
      sources: [
        { key: "github", path: "/hooks/github", verify: "hmac", event: "github.event_received", dedupe: "/deliveryId" },
      ],
      syncedTypes: [prSync, issueSync],
      actions: capabilities.map((c) => c.name),
      rate: { rps: 10, burst: 30 },
      health: "github.app",
    }),
  ],
  health: [
    health(
      "github.app",
      "GitHub App",
      "github.health",
      "Check the GitHub App key in the Vault and that the App is still installed on the organisation.",
      { pauses: ["sync"] },
    ),
  ],
  screens: [
    // Console, Apps, GitHub (admins): the Space's own GitHub app, its Vault values, creating it and its installation
    screen("console.github-app", "console", "ui:ConsoleGithubApp", {
      a: {
        create: ["github.app.create_manifest", { org: "/draft/org" }],
        complete: ["github.app.complete", { code: "/state/code", state: "/state/state" }],
      },
      needs: ["connectors.manage"],
      empty: "Using the Vyre GitHub app",
      primary: "Create one for us",
    }),
    screen("github.pull-request", "records", "ui:PullRequestPage", {
      q: {
        pullRequest: ["github.pull_request.get", { repo: "/state/repo", number: "/state/number" }, true],
        files: ["github.pull_request.list_files", { repo: "/state/repo", number: "/state/number" }, true],
        checks: ["github.pull_request.checks", { repo: "/state/repo", number: "/state/number" }, true],
        diff: ["github.pull_request.diff", { repo: "/state/repo", number: "/state/number" }, false],
      },
      a: {
        askFix: ["github.pull_request.ask_author_fix", { recordId: "/state/recordId", checkName: "/state/checkName" }],
        rerun: ["github.pull_request.rerun_checks", { repo: "/state/repo", number: "/state/number" }],
        comment: ["github.pull_request.comment", { repo: "/state/repo", number: "/state/number", body: "/state/body" }],
        merge: [
          "github.pull_request.merge",
          { repo: "/state/repo", number: "/state/number", method: "/state/method" },
          "Merge this pull request?",
        ],
        close: [
          "github.pull_request.close",
          { repo: "/state/repo", number: "/state/number" },
          "Close this pull request without merging?",
        ],
      },
      empty: "Pull request not found",
    }),
    screen("github.issue", "records", "ui:IssuePage", {
      q: { issue: ["github.issue.get", { repo: "/state/repo", number: "/state/number" }, true] },
      a: {
        assign: ["github.issue.assign_agent", { recordId: "/state/recordId", agentId: "/state/agentId" }],
        comment: ["github.issue.comment", { repo: "/state/repo", number: "/state/number", body: "/state/body" }],
        close: ["github.issue.close", { repo: "/state/repo", number: "/state/number" }, "Close this issue?"],
      },
      empty: "Issue not found",
    }),
    screen("github.setup", "console", "ui:GithubAppWizard", {
      q: { app: ["github.app.get", {}, true], repos: ["github.repos.list", { query: "/state/query" }, true] },
      a: {
        create: ["github.app.create_manifest", { org: "/state/org", name: "/state/name" }],
        complete: ["github.app.complete", { code: "/state/code", state: "/state/state" }],
      },
      empty: "GitHub is not connected",
      primary: "Create the GitHub App",
      needs: ["connectors.manage"],
    }),
  ],
  steps: [
    step("github.repos.list", "GitHub · List repositories", "data", "capability", {
      cap: "github.repos.list",
      effects: "read",
      in: { installationId: t.opt(t.int()), query: t.opt(t.str()) },
      out: { repos: t.arr(t.obj({ repo, private: t.bool(), defaultBranch: t.str(), url: t.str() })) },
    }),
    step("github.pull_request.get", "GitHub · Read a pull request", "data", "capability", {
      cap: "github.pull_request.get",
      effects: "read",
      in: prRef,
      out: { pullRequest: prRow },
    }),
    step("github.issue.create", "GitHub · Open an issue", "data", "capability", {
      cap: "github.issue.create",
      effects: "outward",
      gateAct: "post",
      idempotency: "key",
      in: { repo, title: t.str(), body: t.opt(t.str()), labels: t.opt(t.arr(t.str())) },
      out: { issue: issueRow },
    }),
    step("github.issue.comment", "GitHub · Comment on an issue", "data", "capability", {
      cap: "github.issue.comment",
      effects: "outward",
      gateAct: "post",
      idempotency: "key",
      in: { repo, number: t.int({ minimum: 1 }), body: t.str() },
      out: { commentId: t.int() },
    }),
    step("github.issue.assign_agent", "GitHub · Assign an issue to an agent", "data", "capability", {
      cap: "github.issue.assign_agent",
      effects: "write",
      idempotency: "key",
      in: { recordId: id.record, agentId: id.agent },
      out: { taskId: id.task },
    }),
  ],
});
