// Only a real refusal by the provider reads as an account that needs signing in again. A tool that fails, an MCP server answering 401 or a line that says "unauthorized" about something else is a failed
// turn with its reason, and the account stays usable (a turn that failed on a tool call once marked an account as needing a sign-in, and the Console then said the team had no AI account).
import test from "node:test";
import assert from "node:assert/strict";
import { classifyCli } from "../src/drivers/cli/errors.ts";

test("the provider's refusal and the engine's own login lines are auth failures", () => {
  for (const said of [
    "Invalid API key · Please run /login",
    "Not logged in · Please run /login",
    "unexpected status 401 Unauthorized: Missing bearer or basic authentication in header",
    "API Error: 401 {\"type\":\"error\",\"error\":{\"type\":\"authentication_error\",\"message\":\"invalid x-api-key\"}}",
    "Your access token could not be refreshed. Please log out and sign in again.",
    "OAuth token has expired",
  ])
    assert.equal(classifyCli(said), "provider.auth_failed", said);
});

test("a failing tool or another service's refusal is not an account sign-in problem", () => {
  for (const said of [
    "MCP tool vyre/files_tree failed: 401 Unauthorized",
    "Tool call could not be handled: the arguments did not match the schema (authentication field missing)",
    "The tool input was unauthorized for this folder",
    "GitHub answered 401: sign in to continue",
    "Error calling tool 'hooks_set': Unauthorized",
  ])
    assert.notEqual(classifyCli(said), "provider.auth_failed", said);
});
