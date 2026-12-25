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

test("safety checkers, embeddings, pictures, speech and music are known by name when the provider says nothing", () => {
  for (const id of ["voyage-3-large", "intfloat/e5-mistral-7b-instruct", "all-minilm:l6-v2", "black-forest-labs/FLUX.1-schnell", "ideogram-v3", "recraft-v3", "canopylabs/orpheus-v1-english", "aqa", "lyria-002", "meta-llama/llama-guard-4-12b", "llama-prompt-guard-2-86m", "openai/gpt-oss-safeguard-20b"]) assert.equal(isChatModel(id), false, id);
  for (const id of ["minimax-m2", "mistralai/mistral-large", "qwen3-235b", "gemini-3-pro", "gpt-oss-120b", "nova-pro-v1", "anthropic/claude-opus-5.6"]) assert.equal(isChatModel(id), true, id);
});
