// Whether the wiki is running publicly (no login) or inside the member dashboard.
// Only updated in the browser so SSR never mutates process-global state across concurrent requests.
export const wikiMode = { public: false };
/** Base for API calls: the read-only public proxy, or the member proxy. */
export const apiRoot = (isPublic = wikiMode.public) => (isPublic ? "/api/public" : "/api/internal");
