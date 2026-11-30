import { demoFetch } from "@/lib/server/demo";
import { KeyNotSetError, ProviderError, sarvamTranscribe } from "@/lib/server/providers";

const MAX_BYTES = 2 * 1024 * 1024;

export async function POST(req: Request) {
  const mode = req.headers.get("x-mode") === "demo" ? "demo" : "own";
  const form = await req.formData();
  const audio = form.get("audio");
  if (!(audio instanceof Blob)) return Response.json({ error: "audio is required" }, { status: 400 });
  if (audio.size > MAX_BYTES) return Response.json({ error: "Chunk too large" }, { status: 413 });

  if (mode === "demo") {
    const fwd = new FormData();
    fwd.append("audio", audio, "chunk.wav");
    return demoFetch("/hackathon/transcribe", req, { method: "POST", body: fwd });
  }

  try {
    const { text, language } = await sarvamTranscribe(req.headers.get("x-sarvam-key") || "", audio);
    return Response.json({ text, language });
  } catch (e) {
    if (e instanceof KeyNotSetError) return Response.json({ error: e.message, code: "key_not_set" }, { status: 400 });
    if (e instanceof ProviderError) return Response.json({ error: e.message }, { status: e.status });
    return Response.json({ error: "Speech-to-text failed" }, { status: 500 });
  }
}
