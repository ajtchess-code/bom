// The wiki's pages ask their host who is logged in and whether it takes reports. This copy has neither, so they hide those controls.
export function GET() {
  return Response.json({ user: null, admin: false, login: false, reports: false, turnstile: "" }, { headers: { "cache-control": "public, max-age=3600" } });
}
