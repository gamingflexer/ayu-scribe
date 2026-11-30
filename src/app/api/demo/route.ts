import { connection } from "next/server";
import { DEMO_API, demoKey } from "@/lib/server/demo";

// Is the hosted demo available, and how much of its budget is left?
export async function GET() {
  await connection(); // read the key and budget per request, never at build time
  if (!demoKey()) {
    return Response.json({ configured: false, open: false, reason: "Demo key not set on this server" });
  }
  try {
    const res = await fetch(`${DEMO_API}/hackathon/status`, { cache: "no-store" });
    const data = await res.json();
    return Response.json({ configured: true, ...data });
  } catch {
    return Response.json({ configured: true, open: false, reason: "Demo API unreachable" });
  }
}
