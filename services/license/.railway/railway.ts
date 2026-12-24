// Railway's settings for the license service (Infrastructure as Code). It is applied to a Railway project that holds only this
// service: an apply removes what the file does not name.
// The secrets are set once with the CLI and kept with preserve(); no value of theirs is ever in this file.
import { defineRailway, preserve, project, service, volume } from "railway/iac";

const REGION = "us-east4-eqdc4a"; // US East (Virginia). The service must be hosted in the United States.

export default defineRailway(() => { // standard-ok: Railway reads this file through its default export
  const data = volume("license-data", { region: REGION });
  const license = service("license", {
    build: { builder: "DOCKERFILE", dockerfilePath: "services/license/Dockerfile" },
    deploy: {
      healthcheckPath: "/healthz",
      healthcheckTimeout: 60,
      restartPolicyType: "ALWAYS",
      requiredMountPath: "/data",
      drainingSeconds: 10,
      // One replica: the database is one SQLite file and the rate limits are in memory.
      multiRegionConfig: { [REGION]: { numReplicas: 1 } },
    },
    env: {
      LICENSE_SIGNING_SEED: preserve(),
      LICENSE_ADMIN_TOKEN: preserve(),
      LICENSE_DB: "/data/license.sqlite",
      LICENSE_TRUST_PROXY: "x-real-ip",
      PORT: "8787",
    },
    volumeMounts: { "/data": { ...data, backupSchedules: ["DAILY", "WEEKLY", "MONTHLY"] } },
  });
  return project("vyre-license", { resources: [license, data] });
});
