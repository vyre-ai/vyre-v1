import test from "node:test";
import assert from "node:assert/strict";
import { counts, flowFor, isStepKey, nextAfter, resumeAt, shouldAutoOpen, stepsOf } from "./flow.ts";

test("each flow has unique step keys and the owner flowchart order", () => {
  for (const f of ["personal", "team", "member"] as const)
    assert.equal(new Set(stepsOf(f).map((s) => s.key)).size, stepsOf(f).length);
  assert.deepEqual(
    stepsOf("personal").map((s) => s.key),
    ["ai", "interview", "sessions", "folders", "chrome", "phone", "win", "team"],
  );
  assert.deepEqual(
    stepsOf("team").map((s) => s.key),
    ["org", "space_ai", "workspace", "sign_in", "people", "invites"],
    "the six team steps that have something real behind them: agents, shared data and the first win are not shown until they are built",
  );
  assert.deepEqual(
    stepsOf("member").map((s) => s.key),
    ["mine", "ai", "apps", "interview", "agents"],
    "a member is not offered a Personal Space step with nothing behind it",
  );
  assert.equal(stepsOf("member")[1]!.card, "connect_ai", "a member's own AI account");
});

test("resume opens the first open step, then the first put off, then nothing", () => {
  assert.equal(resumeAt("personal", {}), "ai");
  assert.equal(resumeAt("personal", { ai: "done", interview: "later" }), "sessions");
  const all = Object.fromEntries(stepsOf("member").map((s) => [s.key, "done" as const]));
  assert.equal(resumeAt("member", all), null);
  assert.equal(resumeAt("member", { ...all, apps: "later" }), "apps");
});

test("skipping moves on and the skipped step stays on the rail as later", () => {
  const p = { ai: "later" as const };
  assert.equal(nextAfter("personal", p, "ai"), "interview");
  assert.deepEqual(counts("personal", p), { done: 0, later: 1, total: 8 });
  assert.equal(
    nextAfter(
      "personal",
      { ...Object.fromEntries(stepsOf("personal").map((s) => [s.key, "done"])), ai: "later" },
      "team",
    ),
    "ai",
    "wraps to a step put off",
  );
});

test("which flow, and when it opens by itself", () => {
  assert.equal(flowFor({ kind: "personal" }, true), "personal");
  assert.equal(flowFor({ kind: "team" }, true), "team");
  assert.equal(flowFor({ kind: "team" }, false), "member");
  assert.equal(shouldAutoOpen("member", {}, false), true);
  assert.equal(shouldAutoOpen("member", {}, true), false, "seen once: only the checklist reopens it");
  assert.equal(isStepKey("team", "org"), true);
  assert.equal(isStepKey("team", "nope"), false);
});

test("the screen context names the step and the focus skill for each flow, ids only", async () => {
  const { onboardingScreen } = await import("./screen-context.ts");
  const p = onboardingScreen("personal", "interview", { ai: "done" });
  assert.equal(p.focus, "focus-onboarding");
  assert.deepEqual(p.open, [{ type: "onboarding_step", id: "interview", title: "How you work" }]);
  assert.equal(p.rows.sample[0], "ai: done");
  assert.equal(onboardingScreen("team", null, {}).focus, "focus-onboarding-team");
  assert.deepEqual(onboardingScreen("member", null, {}).open, []);
  assert.equal(onboardingScreen("member", "mine", {}).focus, "focus-onboarding-member");
});

test("any step can be reopened whatever its state, and changing a choice keeps the walk consistent: a reopened step is open until it is done again, nothing else moves", async () => {
  const { stepsOf, stateOf, resumeAt } = await import("./flow.ts");
  for (const flow of ["personal", "team", "member"] as const) {
    for (const st of stepsOf(flow)) {
      for (const was of ["done", "later", "open"] as const) {
        const all = Object.fromEntries(stepsOf(flow).map((x) => [x.key, "done" as const]));
        const reopened = {
          ...Object.fromEntries(Object.entries({ ...all, [st.key]: was }).filter(([, v]) => v !== "open")),
        };
        assert.equal(stateOf(reopened, st.key), was);
        for (const other of stepsOf(flow))
          if (other.key !== st.key)
            assert.equal(stateOf(reopened, other.key), "done", `${flow}/${st.key}: ${other.key} is untouched`);
        assert.equal(resumeAt(flow, reopened), was === "done" ? null : st.key, `${flow}/${st.key} as ${was}`);
      }
    }
  }
});

test("a step with nothing behind it is not shown anywhere: no flow lists an unbuilt card", async () => {
  const { UNBUILT } = await import("./flow.ts");
  for (const f of ["personal", "team", "member"] as const)
    for (const s of stepsOf(f)) assert.ok(!UNBUILT.has(s.card), `${f}: ${s.key}`);
});

test("asking the setup screen for the AI step opens that step in every flow, and never the first one by mistake", async () => {
  const { openKey } = await import("./flow.ts");
  assert.equal(openKey("team", "ai"), "space_ai", "a team Space calls its AI step space_ai");
  assert.equal(openKey("personal", "ai"), "ai");
  assert.equal(openKey("member", "ai"), "ai");
  assert.equal(openKey("team", "space_ai"), "space_ai");
  assert.equal(openKey("team", "nothing_like_it"), null, "an unknown key opens the first step, as no key does");
  assert.equal(openKey("team", undefined), null);
  assert.equal(openKey(null, "ai"), "ai", "before the flow is known the key is kept");
  for (const f of ["personal", "team", "member"] as const) {
    const step = stepsOf(f).find((s) => s.key === openKey(f, "ai"));
    assert.ok(step && (step.card === "space_ai" || step.card === "connect_ai"), f);
  }
});
