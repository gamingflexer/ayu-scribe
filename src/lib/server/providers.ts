// Calls to the speech and language models when the user brings their own keys.
// Keys arrive per request from the browser and are never stored or logged.

export class KeyNotSetError extends Error {
  constructor(public which: "sarvam" | "gemini") {
    super(`${which === "sarvam" ? "Sarvam" : "Gemini"} key not set`);
  }
}

export class ProviderError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
  }
}

const SARVAM_URL = "https://api.sarvam.ai/speech-to-text";
const SARVAM_MODELS = ["saaras:v4", "saaras:v3"]; // latest first; v3 only if v4 rejects the request (400/422)

export async function sarvamTranscribe(key: string, wav: Blob): Promise<{ text: string; language?: string }> {
  if (!key) throw new KeyNotSetError("sarvam");
  let lastError = "";
  for (const model of SARVAM_MODELS) {
    const form = new FormData();
    form.append("file", wav, "chunk.wav");
    form.append("model", model);
    const res = await fetch(SARVAM_URL, {
      method: "POST",
      headers: { "api-subscription-key": key },
      body: form,
    });
    if (res.ok) {
      const data = (await res.json()) as { transcript?: string; language_code?: string };
      return { text: (data.transcript ?? "").trim(), language: data.language_code };
    }
    lastError = `${res.status} ${(await res.text()).slice(0, 200)}`;
    if (res.status === 401 || res.status === 403) throw new ProviderError("Sarvam rejected the key", 401);
    if (res.status !== 400 && res.status !== 422) break; // only a model mismatch is worth another model
  }
  throw new ProviderError(`Sarvam error: ${lastError}`);
}

const GEMINI_MODELS = ["gemini-3.1-flash-lite", "gemini-3.1-flash-lite-preview", "gemini-2.5-flash-lite"];

export async function geminiJson(key: string, system: string, user: string): Promise<unknown> {
  if (!key) throw new KeyNotSetError("gemini");
  let lastError = "";
  for (const model of GEMINI_MODELS) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0.1, maxOutputTokens: 4096 },
        }),
      },
    );
    if (res.ok) {
      const data = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
      try {
        return JSON.parse(text);
      } catch {
        throw new ProviderError("The model did not return valid JSON");
      }
    }
    lastError = `${res.status} ${(await res.text()).slice(0, 200)}`;
    if (res.status === 400 && /API key/i.test(lastError)) throw new ProviderError("Gemini rejected the key", 401);
    if (res.status === 401 || res.status === 403) throw new ProviderError("Gemini rejected the key", 401);
    if (res.status !== 404) break; // 404 = model not offered to this key; try the next one
  }
  throw new ProviderError(`Gemini error: ${lastError}`);
}
