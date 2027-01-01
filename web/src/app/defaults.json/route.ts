import { blankAdmin, blankState } from "@/lib/blank";

// Written once at build time (static export) and read by the server.
export const dynamic = "force-static";

export function GET() {
  return Response.json({ workspace: blankState(), platform: blankAdmin() });
}
