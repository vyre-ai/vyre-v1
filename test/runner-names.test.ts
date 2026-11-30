// Every name the product builds for Docker, built by the product's own functions from real-shaped ids, is one the runner's first look takes for its kind (and refuses for the others' paths). rc.44 made a Space browser network name the runner
// refused, and a workspace's people volume the runner would not remove; neither was found by a test because the tests wrote the names by hand with short ids.
import test from "node:test";
import assert from "node:assert/strict";
import { judge } from "../host/src/sites-runner/policy.ts";
import { browserNameFor } from "../modules/computers/sbrowser/names.ts";
import { browserNetworkOf } from "../modules/computers/sbrowser/docker.ts";
import {
  filesVolume,
  homeVolume,
  peopleVolume,
  projectVolume,
  workspaceName,
  workspaceNetworkName,
} from "../modules/terminal/workspace.ts";

const req = (method: string, path: string, query = "") => ({ method, path, query: new URLSearchParams(query) });
const AGENT = "agt_01a22cae4fc5456d9ea77cd63eb35322";
const SPACE = "spc_2a7c98c337e1dfd2e05e1aab";

test("the Space browser's names pass the runner", () => {
  const name = browserNameFor(SPACE);
  const net = browserNetworkOf(name);
  assert.equal(judge(req("POST", "/containers/create", `name=${name}`)).ok, true, "container create");
  assert.equal(judge(req("POST", `/containers/${name}/start`)).ok, true, "container start");
  assert.equal(judge(req("GET", `/networks/${net}`)).ok, true, "network read");
  assert.equal(judge(req("POST", `/networks/${net}/connect`)).ok, true, "ingress joins it");
  assert.equal(judge(req("DELETE", `/networks/${net}`)).ok, true, "network removed");
  assert.equal(judge(req("DELETE", `/volumes/${name}-data`)).ok, true, "volume removed");
});

test("a workspace's names pass the runner: container, volumes, project volume, network", () => {
  assert.equal(judge(req("POST", "/containers/create", `name=${workspaceName(AGENT)}`)).ok, true, "container create");
  for (const v of [homeVolume(AGENT), filesVolume(AGENT), peopleVolume(AGENT)])
    assert.equal(judge(req("DELETE", `/volumes/${v}`)).ok, true, `volume ${v} removed`);
  assert.equal(
    judge(req("GET", `/volumes/${projectVolume("prj_01a22cae4fc5456d9ea77cd63eb35322")}`)).ok,
    true,
    "project volume read",
  );
  assert.equal(judge(req("GET", `/networks/${workspaceNetworkName(AGENT)}`)).ok, true, "network read");
});
