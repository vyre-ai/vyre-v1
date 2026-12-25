// What may stand in a model list.
import test from "node:test";
import assert from "node:assert/strict";
import { isChatModel } from "./chat-model.ts";

test("Google speech and picture models are not offered though Google says they write text; its chat models are", () => {
  const row = { supportedGenerationMethods: ["generateContent", "countTokens"] };
  for (const id of ["gemini-2.5-flash-preview-tts", "gemini-2.5-flash-image", "gemini-2.5-computer-use-preview"]) assert.equal(isChatModel(id, row), false, id);
  assert.equal(isChatModel("gemini-2.5-pro", row), true);
  assert.equal(isChatModel("gemini-2.5-pro", { supportedGenerationMethods: ["embedContent"] }), false);
});

test("picture, speech, ranking and completion models are known by name when the provider says nothing", () => {
  for (const id of ["flux-1-dev", "black-forest-labs/flux-schnell", "stable-diffusion-3.5", "kokoro-82m", "gte-qwen2", "jina-colbert-v2", "gpt-3.5-turbo-instruct"]) assert.equal(isChatModel(id), false, id);
  for (const id of ["gpt-5", "claude-sonnet-5-6", "llama-3.3-70b-instruct", "mistral-large", "deepseek-r1"]) assert.equal(isChatModel(id), true, id);
});
