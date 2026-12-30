// The words the list of commands that ask first goes by: which programs stand before another command, which flags take a value, and which words of a program put something live, delete it or change a database.
// Also here: what a line for a database program does, because that is read from its SQL. How everything else is read is in command-asks.ts.
import type { Simple } from "./shell-words.ts";

export type AskKind = "deploy" | "delete" | "database" | "containers" | "push" | "remote" | "unread";
export interface CommandAsk {
  kind: AskKind;
  /** What will happen to what, after "wants to". */
  says: string;
}

export const ask = (kind: AskKind, says: string): CommandAsk => ({ kind, says });
export const short = (s: string): string => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > 160 ? `${one.slice(0, 159)}…` : one;
};
export const listed = (w: readonly string[]): string => (w.length < 2 ? w.join("") : `${w.slice(0, -1).join(", ")} and ${w.at(-1)}`);
export const bare = (w: readonly string[]): string[] => w.filter((x) => !x.startsWith("-"));
export const has = (w: readonly string[], re: RegExp): boolean => w.some((x) => re.test(x));
export const nameOf = (w: string | undefined): string => (w ?? "").split("/").pop() ?? "";
export const own = <T>(table: Readonly<Record<string, T>>, n: string): T | null => (Object.hasOwn(table, n) ? table[n]! : null);

type Words = Readonly<Record<string, RegExp>>;

/** Words that stand before a command and leave it what it is, with the flags of theirs that take a value. */
export const BEFORE: Readonly<Record<string, RegExp | null>> = {
  env: /^(-[uC]|--(unset|chdir))$/, command: null, builtin: null, time: null, nice: /^(-n|--adjustment)$/, nohup: null, exec: /^-a$/, setsid: null, sudo: /^(-[ugphCTRDrt]|--(user|group|host|prompt|chdir|chroot|role|type|close-from|command-timeout|other-user))$/, doas: /^-[uC]$/, stdbuf: /^(-[ioe]|--(input|output|error))$/, ionice: /^(-[cnp]|--(class|classdata|pid))$/,
  timeout: /^(-[ks]|--(signal|kill-after))$/, xargs: /^(-[PnLdEsa]|--(max-args|max-procs|max-lines|max-chars|delimiter|arg-file|eof))$/, sshpass: /^-[pfdeP]$/, npx: /^(-p|--package|-w|--workspace)$/, bunx: /^(-p|--package)$/, coproc: null, if: null, then: null, else: null, elif: null, do: null, while: null, until: null, "!": null, "{": null,
};

/** Programs that are handed a command somewhere among their words: each place is read. */
export const RUNNERS = /^(busybox|toybox|arch|caffeinate|parallel|script|flock|chroot|unshare|nsenter|unbuffer|strace|ltrace|dotenv|dotenvx|env-cmd|cross-env|op|doppler|infisical|chamber|teller|aws-vault|direnv|mise|asdf|nix|nix-shell|devbox|concurrently|tmux|screen|entr|nodemon|watchexec|watch|trap|alias|heroku|railway|pipx|uvx|with-contenv|gosu|su-exec|runuser|systemd-run|start-stop-daemon|bundle|hyperfine|expect)$/;
/** Programs whose words are only text or files, so a word after `--` is no command. */
export const READERS = /^(git|rg|e?grep|fgrep|ag|ls|cat|echo|printf|head|tail|wc|sed|g?awk|jq|test|\[+|sort|uniq|diff|cp|mv|rm|srm|mkdir|touch|chmod|chown|ln|tee|cd|set|read|curl|wget|which|type|npm|pnpm|yarn|bun|node|deno|tsc|eslint|prettier|vitest|jest|pytest|cargo|go|make|gh|open|code|vim?|nano|less|more|shellcheck|for|select|case)$/;

/** Other names of one and the same program. */
export const ALIAS: Readonly<Record<string, string>> = {
  k: "kubectl", oc: "kubectl", kubecolor: "kubectl", nerdctl: "docker", terragrunt: "terraform", tofu: "terraform", ntl: "netlify", hub: "git", flyctl: "fly", now: "vercel", "valkey-cli": "redis-cli", sls: "serverless", mongo: "mongosh", mariadb: "mysql", fdfind: "fd", "podman-compose": "docker-compose", powershell: "pwsh", batch: "at", ncat: "nc",
};

/** Settings that stand between a program and its first word, with their value: `kubectl -n prod delete` is a delete. A flag not named here is read both ways. */
export const SETTINGS: Words = {
  kubectl: /^(-n|-s|--(namespace|context|kubeconfig|cluster|user|server|as|token))$/, helm: /^(-n|--(namespace|kube-context|kubeconfig))$/, docker: /^(-c|-H|-l|--(context|host|config|log-level))$/, podman: /^(-c|--(connection|url))$/,
  "docker-compose": /^(-f|-p|--(file|project-name|profile|env-file|project-directory))$/, aws: /^--(profile|region|output|endpoint-url|query)$/, gcloud: /^--(project|account|configuration|format)$/, fly: /^(-a|-c|--(app|config))$/, npm: /^(-w|-C|--(prefix|workspace))$/, pnpm: /^(-C|-F|--(dir|filter))$/, yarn: /^--cwd$/, make: /^(-C|-f|-j)$/,
  vercel: /^(-t|-S|-A|-Q|--(token|scope|cwd|local-config|global-config|team))$/, heroku: /^(-a|-r|--(app|remote))$/, railway: /^(-s|-e|-p|--(service|environment|project))$/, bq: /^--(project_id|dataset_id|location|format)$/, gh: /^(-R|--repo)$/,
};
/** Flags that never take a value. */
export const ALONE = /^(-[hvyqV]|--(help|version|verbose|debug|quiet|silent|yes|prod|production|no-color|json|dry-run|force|recursive))$/;

const CLOUD = /\b(deploy|deployment|create|update|delete|destroy|remove|purge|stop|start|restart|reset|resize|up|set|import|restore|swap|scale|add|enable|disable|set-iam-policy|add-iam-policy-binding|remove-iam-policy-binding)\b/;
/** Programs that put something live, and the words of theirs that do. */
export const DEPLOYS: Words = {
  netlify: /^(deploy|sites:delete|env:(set|unset)|api\s+(create|update|delete|cancel|lock|restore|rollback)\w*)\b/, wrangler: /^(deploy|publish|rollback|delete|(pages|versions)\s+deploy|secret\s+(put|delete|bulk)|(kv|r2|queues|vectorize|hyperdrive|pages|workflows|triggers)\b.*\b(put|create|delete|purge|deploy|remove))\b/,
  fly: /^(deploy|launch|scale|secrets\s+(set|unset|import)|(apps?|volumes?|machines?|postgres|pg|mpg|redis|storage|certs|ips)\s+(create|destroy|delete|remove|rm|stop|kill|restart|update|run|extend|release|allocate\S*|failover))\b/,
  railway: /^(up|deploy|redeploy|down|delete|volume\s+delete)\b/, firebase: /^(deploy|hosting:(clone|disable)|functions:delete|firestore:delete|database:(set|remove|update|push))\b/, gcloud: new RegExp(`^(?!(config|auth|components|info|version|help|topic)\\b).*${CLOUD.source}`), serverless: /^(deploy|remove|rollback)\b/, az: new RegExp(`^(?!(account|login|logout|config|configure|version|extension)\\b).*${CLOUD.source}`),
  cdk: /^deploy\b/, sst: /^(deploy|remove)\b/, terraform: /^(run-all\s+|run\s+(--all\s+)?(--\s+)?)?(apply|import|taint|state\s+(rm|mv|push))\b/, pulumi: /^(up|update|refresh)\b/, helm: /^(install|upgrade|rollback|uninstall|delete|push)\b/, helmfile: /^(apply|sync|destroy|delete)\b/, skaffold: /^(run|deploy|delete)\b/, eb: /^(deploy|terminate|create|swap)\b/, kamal: /^(deploy|redeploy|setup|rollback|remove)\b/, cap: /\bdeploy/,
  heroku: /^(container:release|releases:rollback|config:(set|unset)|(ps|dyno):(scale|stop|restart)|apps:destroy|pipelines:promote|addons:(create|destroy)|maintenance:o\w+)\b/, "ansible-playbook": /./, ansible: /^(?!.*\bping\b)./, kubectl: /^(apply|create|replace|patch|set|scale|edit|rollout\s+(restart|undo)|run|expose|label|annotate|cp|new-app|start-build)\b/, surge: /^(?!list|whoami|login)/, "gh-pages": /./,
  lerna: /^publish\b/, changeset: /^publish\b/, "semantic-release": /^/, np: /^/, "release-it": /^/, convex: /^(deploy|import|env\s+(set|remove))\b/, eas: /^(submit|update|deploy|build:submit|channel:(edit|delete)|branch:delete)\b/, fastlane: /\b(release|deploy|beta|deliver|pilot|supply|upload\w*|submit\w*|production)\b/, render: /^(deploys\s+create|services?\s+(create|delete|update)|restart)\b/, modal: /^deploy\b/, amplify: /^(push|publish|delete)\b/,
  supabase: /^(functions\s+(deploy|delete)|secrets\s+(set|unset)|projects\s+(create|delete)|link\s+--force)\b/, gh: /^(workflow\s+run|run\s+rerun|release\s+(create|upload|edit)|(secret|variable)\s+(set|delete)|pr\s+merge)\b/, glab: /^(mr\s+merge|release\s+(create|upload)|ci\s+run|variable\s+(set|update|delete))\b/, doctl: /\b(create|update|create-deployment|power-off|reboot|resize)\b/, hcloud: /\b(create|update|poweroff|shutdown|reboot|rebuild)\b/,
};

/** Programs that delete far from here, or whole folders, and the words of theirs that do. */
export const DELETES: Words = {
  terraform: /^(run-all\s+)?destroy\b/, pulumi: /^(destroy|stack\s+rm)\b/, cdk: /^destroy\b/, kubectl: /^(delete|drain)\b/, aws: /\b(rm|rb|delete-[\w-]+|terminate-[\w-]+)\b/, gh: /^[\w-]+ delete\b/, gsutil: /^(rm|rb)\b/, gcloud: /^storage\s+(rm|rb)\b/, az: /\b(delete|purge)\b/, doctl: /\b(delete|destroy|rm)\b/, hcloud: /\bdelete\b/, "linode-cli": /\b(delete|rm)\b/,
  rclone: /^(delete|deletefile|purge|rmdirs?|sync|move|moveto|cleanup)\b/, s3cmd: /^(del|rm|rb|expire)\b/, mc: /^(rm|rb)\b/, pm2: /^(delete|del|kill)\b/, rimraf: /./, "del-cli": /./, del: /./, tar: /^(?=.*--remove-files)/,
};

/** Programs that change a database, and the words of theirs that do. */
export const DATABASES: Words = {
  prisma: /^(migrate\s+(deploy|reset|dev|resolve)|db\s+(push|seed|execute))\b/, "drizzle-kit": /^(push|migrate|drop)\b/, supabase: /^(db\s+(push|reset)|migration\s+(up|repair))\b/, alembic: /\b(upgrade|downgrade|stamp)\b/, flyway: /\b(migrate|clean|undo|repair)\b/, wrangler: /^d1\s+(migrations\s+apply|delete)\b/,
  mix: /\becto\.(migrate|drop|reset|rollback|setup)\b/, hasura: /^(migrate|metadata|seeds?)\s+(apply|reload|clear|delete|squash)\b/, liquibase: /\b(update\w*|rollback\w*|drop-?all)\b/i, heroku: /^pg:(reset|push|copy|restore|upgrade|promote|killall|unfollow)\b|^pg:backups:(restore|delete)\b/, bq: /^(rm|load|cp|mk|update|insert|truncate|undelete)\b/, createdb: /^/, createuser: /^/, dropuser: /^/, dropdb: /^/, pg_restore: /^/, mongorestore: /^/, mongoimport: /^/, mysqladmin: /^/, turso: /^db\s+(destroy|create|import)\b/,
};

/** The short flags of a database program that take no value: they may stand glued before the one that holds the SQL. */
export const SQL_FLAG: Readonly<Record<string, { alone: string; text: string; long: RegExp; file: RegExp }>> = {
  psql: { alone: "aAbeEHlLnqsStwWxXz01", text: "c", long: /^--com\w*$/, file: /^(-[aAbeEHnqsStwWxXz01]*f.*|--fil\w*(=.*)?)$/ }, mysql: { alone: "ABCEGHNTXbfijnoqrstvwL", text: "e", long: /^--exe\w*$/, file: /^--init-command/ },
  sqlcmd: { alone: "", text: "qQ", long: /^--query$/, file: /^-i/ }, "clickhouse-client": { alone: "mnt", text: "q", long: /^--query$/, file: /^--queries-file/ }, duckdb: { alone: "", text: "cs", long: /^--none$/, file: /^-(init|f)$/ },
};
/** Database programs known only by name: whatever reads as SQL that writes asks. */
export const SQL_CLIENTS = /^(clickhouse|cockroach|usql|pgcli|mycli|litecli|bq|snowsql|snow|turso|trino|beeline|hive|impala-shell|sqlplus|isql|osql|bcp|questdb|surreal|cqlsh|influx|edgedb|gel)$/;
export const REDIS_LOOKS = /^(get|mget|keys|scan|exists|ttl|pttl|type|info|ping|dbsize|hget|hgetall|hmget|hkeys|hlen|lrange|llen|smembers|scard|sismember|zrange|zcard|zscore|strlen|memory|monitor)$/i;

/** Commands whose output is made to be run: what `eval "$(…)"` and `source <(…)` may read. */
export const SETS_UP = /^\s*(\S*\/)?(ssh-agent(\s+-[sc])?|brew\s+shellenv(\s+\w+)?|direnv\s+(hook|export)\s+\w+|(fnm|mise|rtx)\s+(env|activate)(\s+[-\w]+)*|(rbenv|pyenv|nodenv|goenv|jenv|starship|zoxide|atuin|pyenv\s+virtualenv-init)\s+(init|-)(\s+[-\w]+)*|dircolors(\s+-b)?|luarocks\s+path|opam\s+env|conda\s+shell\.\w+\s+hook|minikube\s+docker-env|keychain\s+--eval(\s+[\w-]+)*|[\w-]+\s+completions?(\s+-s)?\s+(ba|z|fi)?sh)\s*$/;

const SQL_WRITES = /\b(insert|update|delete|drop|truncate|alter|create|replace|merge|upsert|grant|revoke|call|do|copy|vacuum|reindex|cluster|refresh|import|load|attach|restore|rename|lock|setval|nextval|lo_\w+|pg_(terminate|cancel)_backend|dblink\w*)\b/i;
const SQL_LOOKS = /^\s*(select|show|explain|describe|desc|with|table|values|use|\\(d|l|c|x|timing|conninfo)|\.(tables|schema|headers?|mode|databases|indexes)|pragma\s+\w+\s*(\(|;|$))/i;
/** Does this SQL only look: every statement starts as a question, and no word that writes stands outside a quoted text. */
export const sqlLooks = (sql: string): boolean => {
  const open = sql.replace(/'(?:[^']|'')*'/g, "''").replace(/"[^"]*"/g, '""').replace(/--[^\n]*/g, " ").replace(/\/\*[\s\S]*?\*\//g, " ");
  // a \g or \! hands the answer on, and a function may say by its name that it writes
  if (/\\(?!(d\w*\+?|l\+?|c|connect|x|timing|conninfo|q|G|gx?(?=\s*(;|$)))(?![\w!]))/.test(open) || /(delete|drop|truncate|insert|update|remove|purge|reset)\w*\s*\(/i.test(open)) return false;
  return !SQL_WRITES.test(open) && !/\binto\b/i.test(open) && open.split(";").every((s) => s.trim() === "" || SQL_LOOKS.test(s));
};
/** The SQL a command line holds, also with its flags glued: -tAc 'x', -e'x', --command=x. */
export function sqlOf(w: readonly string[], n: string): string[] {
  if (n === "sqlite3") return bare(w.slice(1)).slice(1);
  const f = own(SQL_FLAG, n)!;
  const glued = new RegExp(`^-[${f.alone || "-"}]*[${f.text}]([\\s\\S]*)$`);
  return w.flatMap((x, i) => {
    const long = f.long.test(x.replace(/=[\s\S]*$/, ""));
    if (long) return [x.includes("=") ? x.slice(x.indexOf("=") + 1) : (w[i + 1] ?? "")];
    const m = glued.exec(x);
    return m && i > 0 ? [m[1] || (w[i + 1] ?? "")] : [];
  });
}
const JS_WRITES = /\.(insert|update|delete|remove|drop|replace|rename|create|bulkWrite|findOneAnd|findAnd|save|run|admin)\w*\s*(\(|\.(call|apply|bind)\b)|\$(out|merge)\b/i;

export function database(w: readonly string[], n: string, c: Simple): CommandAsk | null {
  const changes = (what: string): CommandAsk => ask("database", `change a database: ${short(what)}`);
  const unread = ask("database", "run something on a database that cannot be read here");
  if (n === "sqlite3" || Object.hasOwn(SQL_FLAG, n)) {
    if (has(w, /^(--version|--help|-V|-\?|-l|--list)$/)) return null;
    const sql = sqlOf(w, n);
    const bad = sql.find((s) => !sqlLooks(s));
    if (bad !== undefined) return changes(bad);
    if (has(w, own(SQL_FLAG, n)?.file ?? /^-init$/) || (c.input && sql.length === 0)) return c.heredoc !== undefined ? (sqlLooks(c.heredoc) ? null : changes(c.heredoc)) : unread;
    return null;
  }
  if (n === "redis-cli") {
    if (c.input) return unread;
    const at = w.findIndex((x, i) => i > 0 && !x.startsWith("-") && !/^-(h|p|a|n|u|-user|-pass)$/.test(w[i - 1]!));
    return at < 0 || REDIS_LOOKS.test(w[at]!) ? null : changes(w.slice(at).join(" "));
  }
  if (n === "mongosh") {
    const js = w.flatMap((x, i) => (x === "--eval" ? [w[i + 1] ?? ""] : x.startsWith("--eval=") ? [x.slice(7)] : [])).join("\n");
    if (c.input || has(w, /\.js$|^(--file(=.*)?|-f.*)$/)) return unread;
    const open = js.replace(/\[\s*(["'`])(\w+)\1\s*\]/g, ".$2");
    return JS_WRITES.test(open) ? changes(js) : /[\w)\]]\s*\[(?!\s*\d+\s*\])|\beval\b|\bFunction\b/.test(open) ? unread : null;
  }
  if (SQL_CLIENTS.test(n)) {
    const bad = w.slice(1).find((x) => /\s/.test(x) && (SQL_WRITES.test(x) || SQL_LOOKS.test(x)) && !sqlLooks(x));
    if (bad !== undefined) return changes(bad);
    if (c.input) return c.heredoc !== undefined && sqlLooks(c.heredoc) ? null : unread;
  }
  const line = w.slice(1).join(" ");
  const script = /^(python[\d.]*|php)$/.test(n) ? nameOf(bare(w.slice(1))[0]) : n;
  const tool =
    own(DATABASES, n)?.test(line) ||
    (/^(dbmate|goose|migrate|sqlx|diesel|atlas)$/.test(n) && /\b(up|down|drop|migrate|apply|redo|reset|run|revert|rollback)\b/.test(line)) ||
    (/^(knex|sequelize|sequelize-cli|typeorm[\w-]*|rails|rake|artisan)$/.test(script) && /\b(migrate|migration:(run|revert)|db:(drop|reset|migrate|seed|rollback|setup|schema:load|wipe|undo)|migrate:\w+)\b/.test(line) && !/:status\b/.test(line)) ||
    (script === "manage.py" && /(^|\s)(migrate|flush|loaddata|sqlflush)\b/.test(line));
  if (tool) return ask("database", `change a database with ${short(w.join(" "))}`);
  if (n === "wrangler" && /^d1\s+execute\b/.test(line)) {
    const at = w.findIndex((x) => /^--command(=|$)/.test(x));
    const sql = at < 0 ? "" : w[at]!.includes("=") ? w[at]!.slice(10) : (w[at + 1] ?? "");
    return at < 0 ? unread : sqlLooks(sql) ? null : changes(sql);
  }
  return null;
}
