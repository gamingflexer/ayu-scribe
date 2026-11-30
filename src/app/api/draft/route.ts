import { catalogueForPrompt } from "@/lib/medicines";
import { demoFetch } from "@/lib/server/demo";
import { DRAFT_SYSTEM, draftUserMessage } from "@/lib/server/prompt";
import { KeyNotSetError, ProviderError, geminiJson } from "@/lib/server/providers";

const MAX_TRANSCRIPT = 24000;

export async function POST(req: Request) {
  const mode = req.headers.get("x-mode") === "demo" ? "demo" : "own";
  const body = (await req.json().catch(() => ({}))) as { transcript?: string; final?: boolean };
  const transcript = String(body.transcript || "").trim().slice(-MAX_TRANSCRIPT);
  if (!transcript) return Response.json({ error: "transcript is required" }, { status: 400 });
  // The full list goes with the final pass only; live drafts rely on the code check, which keeps them cheap.
  const catalogue = body.final ? catalogueForPrompt() : "";

  if (mode === "demo") {
    return demoFetch("/hackathon/draft", req, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ transcript, final: !!body.final, catalogue }),
    });
  }

  try {
    const note = await geminiJson(
      req.headers.get("x-gemini-key") || "",
      DRAFT_SYSTEM,
      draftUserMessage(transcript, catalogue, !!body.final),
    );
    return Response.json({ note });
  } catch (e) {
    if (e instanceof KeyNotSetError) return Response.json({ error: e.message, code: "key_not_set" }, { status: 400 });
    if (e instanceof ProviderError) return Response.json({ error: e.message }, { status: e.status });
    return Response.json({ error: "Drafting the note failed" }, { status: 500 });
  }
}
