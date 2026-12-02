import assert from "node:assert/strict";
import test from "node:test";
import { generateGeminiJson } from "../src/modules/ai/ai.service.js";
import {
  aiAssignmentDraftRequestSchema,
  aiInsightsResponseSchema,
  aiReportDraftResponseSchema,
  aiStudentRequestSchema,
} from "../src/modules/ai/ai.validator.js";

const config = {
  GEMINI_API_KEY: "test-secret",
  GEMINI_MODEL: "gemini-3.5-flash-lite",
};

test("Gemini drafts use the server key header and validate structured output", async (t) => {
  let requestOptions;
  const fetchMock = t.mock.method(globalThis, "fetch", async (url, options) => {
    requestOptions = { url: String(url), options };
    return {
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: JSON.stringify({ comment: "A thoughtful monthly report comment grounded in the progress data." }) }] } }],
      }),
    };
  });

  const result = await generateGeminiJson({
    config,
    systemInstruction: "Write a draft.",
    prompt: "Academic metrics only.",
    responseSchema: { type: "OBJECT" },
    outputSchema: aiReportDraftResponseSchema,
  });

  assert.equal(fetchMock.mock.callCount(), 1);
  assert.match(requestOptions.url, /models\/gemini-3\.5-flash-lite:generateContent$/);
  assert.equal(new URL(requestOptions.url).search, "");
  assert.equal(requestOptions.options.headers["x-goog-api-key"], "test-secret");
  assert.equal(requestOptions.options.signal.aborted, false);
  assert.equal(JSON.parse(requestOptions.options.body).generationConfig.temperature, undefined);
  assert.match(result.comment, /monthly report comment/);
});

test("Gemini configuration errors and provider failures are explicit and sanitized", async (t) => {
  await assert.rejects(
    generateGeminiJson({
      config: { GEMINI_API_KEY: "" },
      systemInstruction: "Write a draft.",
      prompt: "Metrics.",
      responseSchema: {},
      outputSchema: aiInsightsResponseSchema,
    }),
    (error) => error.status === 503 && /not configured/.test(error.message),
  );

  const providerLogs = [];
  t.mock.method(console, "error", (...args) => providerLogs.push(args));
  t.mock.method(globalThis, "fetch", async () => ({ ok: false, status: 403 }));
  await assert.rejects(
    generateGeminiJson({
      config,
      systemInstruction: "Write a draft.",
      prompt: "Metrics.",
      responseSchema: {},
      outputSchema: aiInsightsResponseSchema,
    }),
    (error) => error.status === 502 && /API key or project permissions/.test(error.message),
  );
  assert.deepEqual(providerLogs, [["Gemini API request failed", { model: config.GEMINI_MODEL, status: 403 }]]);
});

test("Gemini request and model errors point to their server-side configuration", async (t) => {
  for (const [status, message] of [
    [400, /configured model and Gemini request settings/],
    [404, /configured Gemini model was not found/],
  ]) {
    t.mock.method(globalThis, "fetch", async () => ({ ok: false, status }));
    await assert.rejects(
      generateGeminiJson({
        config,
        systemInstruction: "Write a draft.",
        prompt: "Academic metrics only.",
        responseSchema: {},
        outputSchema: aiInsightsResponseSchema,
      }),
      (error) => error.status === 502 && message.test(error.message),
    );
    t.mock.reset();
  }
});

test("Gemini rejects output that does not match the requested response shape", async (t) => {
  t.mock.method(globalThis, "fetch", async () => ({
    ok: true,
    json: async () => ({
      candidates: [{ content: { parts: [{ text: JSON.stringify({ summary: "No identifiers." }) }] } }],
    }),
  }));
  await assert.rejects(
    generateGeminiJson({
      config,
      systemInstruction: "Write insights.",
      prompt: "Metrics.",
      responseSchema: { type: "OBJECT" },
      outputSchema: aiInsightsResponseSchema,
    }),
    (error) => error.status === 502 && /could not be validated/.test(error.message),
  );
});

test("Gemini timeouts return an explicit retryable error", async (t) => {
  const timeoutError = new Error("deadline exceeded");
  timeoutError.name = "TimeoutError";
  t.mock.method(globalThis, "fetch", async () => { throw timeoutError; });
  await assert.rejects(
    generateGeminiJson({
      config,
      systemInstruction: "Write insights.",
      prompt: "Metrics.",
      responseSchema: { type: "OBJECT" },
      outputSchema: aiInsightsResponseSchema,
    }),
    (error) => error.status === 504 && /too long/.test(error.message),
  );
});

test("AI request schemas bound identifiers, month values, and teacher prompts", () => {
  const studentMembershipId = "507f1f77bcf86cd799439011";
  assert.equal(aiStudentRequestSchema.safeParse({ studentMembershipId, month: "2026-03" }).success, true);
  assert.equal(aiStudentRequestSchema.safeParse({ studentMembershipId: "invalid", month: "2026-03" }).success, false);
  assert.equal(aiStudentRequestSchema.safeParse({ studentMembershipId, month: "2026-13" }).success, false);
  assert.equal(aiAssignmentDraftRequestSchema.safeParse({ prompt: "Create a short fractions exercise." }).success, true);
  assert.equal(aiAssignmentDraftRequestSchema.safeParse({ prompt: "  " }).success, false);
  assert.equal(aiAssignmentDraftRequestSchema.safeParse({ prompt: "x".repeat(1201) }).success, false);
});
