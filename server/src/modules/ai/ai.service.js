import { HttpError } from "../../utils/http-error.js";

export async function generateGeminiJson({ config, systemInstruction, prompt, responseSchema, outputSchema }) {
  const apiKey = config.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new HttpError(503, "AI tools are not configured on the server.");
  const model = config.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";

  let response;
  try {
    response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            responseSchema,
            maxOutputTokens: 1200,
          },
        }),
        signal: AbortSignal.timeout(25_000),
      },
    );
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      throw new HttpError(504, "Gemini took too long to respond. Try again.");
    }
    throw new HttpError(502, "Gemini is temporarily unavailable. Try again shortly.");
  }

  if (!response.ok) {
    console.error("Gemini API request failed", { model, status: response.status });
    throw new HttpError(
      response.status === 429 ? 503 : 502,
      getProviderErrorMessage(response.status),
    );
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new HttpError(502, "Gemini returned an invalid response. Try again.");
  }

  const parts = payload?.candidates?.[0]?.content?.parts;
  const text = Array.isArray(parts)
    ? parts.filter((part) => part && !part.thought && typeof part.text === "string").map((part) => part.text).join("").trim()
    : "";
  if (!text) throw new HttpError(502, "Gemini returned an empty response. Try again.");

  let draft;
  try {
    draft = JSON.parse(text);
  } catch {
    throw new HttpError(502, "Gemini returned an invalid draft. Try again.");
  }

  const result = outputSchema.safeParse(draft);
  if (!result.success) throw new HttpError(502, "Gemini returned a draft that could not be validated. Try again.");
  return result.data;
}

function getProviderErrorMessage(status) {
  if (status === 429) return "Gemini is temporarily busy or its request quota is exhausted. Try again later.";
  if (status === 401 || status === 403) {
    return "Gemini rejected the server API key or project permissions. Check the backend Gemini API settings.";
  }
  if (status === 400) {
    return "Gemini rejected the draft request. Check the configured model and Gemini request settings.";
  }
  if (status === 404) return "The configured Gemini model was not found. Check GEMINI_MODEL on the server.";
  return "Gemini could not complete this draft. Try again.";
}
