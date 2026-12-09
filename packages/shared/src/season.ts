export type Season = 'christmas' | null;
/** The seasonal look, on the guild's calendar (US Central): November 27 to January 6. Same start as Jolly Misfit's voice. */
export function seasonFor(now: Date = new Date(), override?: string | null): Season {
  const forced = String(override ?? '').trim().toLowerCase();
  if (forced === 'christmas') return 'christmas';
  if (['off', 'none', 'default'].includes(forced)) return null;
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'numeric', day: 'numeric' }).formatToParts(now);
  const month = Number(parts.find((p) => p.type === 'month')?.value), day = Number(parts.find((p) => p.type === 'day')?.value);
  return month === 12 || (month === 11 && day >= 27) || (month === 1 && day <= 6) ? 'christmas' : null;
}
