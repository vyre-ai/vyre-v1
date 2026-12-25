// Before a job with a key starts: the protected place it takes the key from must be there and be protected. GitHub makes a missing one by itself, open to every branch.
//   GH_TOKEN=.. GITHUB_REPOSITORY=owner/name node scripts/release/environment.ts <ios-beta|ios-store>
import { pathToFileURL } from "node:url";

export interface Environment {
  deployment_branch_policy?: { custom_branch_policies?: boolean } | null;
  protection_rules?: { type: string; reviewers?: { reviewer?: { login?: string } }[] }[];
  can_admins_bypass?: boolean;
}
const OWNER = "irfad7";
export type Branches = { name: string; type?: string }[];

/** What is wrong with the place, in words; nothing when it may hold a key. */
export function faults(name: string, env: Environment, branches: Branches): string[] {
  const out: string[] = [];
  const onlyMain =
    branches.length === 1 && branches[0]!.name === "main" && (branches[0]!.type ?? "branch") === "branch";
  if (env.deployment_branch_policy?.custom_branch_policies !== true || !onlyMain)
    out.push("it must be allowed for the branch main only");
  if (name !== "ios-store") return out;
  const reviewers = env.protection_rules?.find((r) => r.type === "required_reviewers")?.reviewers ?? [];
  if (!reviewers.length || reviewers.some((r) => r.reviewer?.login !== OWNER))
    out.push(`it must ask ${OWNER}, and nobody else, for a yes`);
  if (env.can_admins_bypass !== false) out.push("administrators must not be able to skip the yes");
  return out;
}

export type Get = (path: string) => Promise<unknown>;

export async function check(name: string, get: Get): Promise<void> {
  const at = `/environments/${name}`;
  const env = (await get(at)) as Environment;
  const branches = env.deployment_branch_policy?.custom_branch_policies
    ? ((await get(`${at}/deployment-branch-policies`)) as { branch_policies: Branches }).branch_policies
    : [];
  const wrong = faults(name, env, branches);
  if (wrong.length)
    throw new Error(`the environment ${name} is not safe for a key: ${wrong.join("; ")} (docs/release/iphone.md)`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const name = process.argv[2] ?? "";
  const { GH_TOKEN: bearer, GITHUB_REPOSITORY: repo } = process.env;
  if (!["ios-beta", "ios-store"].includes(name) || !bearer || !repo)
    throw new Error("usage: environment.ts <ios-beta|ios-store>, with GH_TOKEN and GITHUB_REPOSITORY set");
  await check(name, async (path) => {
    const res = await fetch(`https://api.github.com/repos/${repo}${path}`, {
      headers: { authorization: `Bearer ${bearer}`, accept: "application/vnd.github+json" },
    });
    if (!res.ok)
      throw new Error(`no environment ${name} could be read (${res.status}): make it first (docs/release/iphone.md)`);
    return res.json();
  });
}
