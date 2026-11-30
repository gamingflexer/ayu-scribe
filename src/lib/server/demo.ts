// "Try the demo" mode: the server forwards to the hosted demo API with a key
// that lives only in this server's environment. Browsers never see it.

export const DEMO_API = (process.env.AYU_DEMO_API || "https://api.ayuapp.com").replace(/\/$/, "");

export function demoKey(): string {
  return (process.env.AYU_DEMO_KEY || "").trim();
}

export function visitor(req: Request): string {
  return (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "local";
}

export async function demoFetch(path: string, req: Request, init: RequestInit = {}): Promise<Response> {
  const key = demoKey();
  if (!key) {
    return Response.json({ error: "Demo key not set on this server", code: "key_not_set" }, { status: 503 });
  }
  let res: Response;
  try {
    res = await fetch(`${DEMO_API}${path}`, {
      ...init,
      headers: { ...(init.headers || {}), "X-Demo-Key": key, "X-Demo-Client": visitor(req) },
      cache: "no-store",
      signal: AbortSignal.timeout(45000),
    });
  } catch {
    return Response.json({ error: "Demo API unreachable, try again", code: "network" }, { status: 502 });
  }
  const body = await res.text();
  if (!body.trim().startsWith("{")) {
    return Response.json({ error: `Demo API error (${res.status})`, code: "upstream" }, { status: res.ok ? 502 : res.status });
  }
  return new Response(body, { status: res.status, headers: { "content-type": res.headers.get("content-type") || "application/json" } });
}
