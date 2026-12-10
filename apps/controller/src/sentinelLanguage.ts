// Sentinel's language pass: turns how players actually type into the plain wording Sentinel's question rules expect.
//   "yo who yoinked @Sam's perms in #pb-chat lst nite lol" → "who removed @Sam's permissions in #pb-chat in the last 24 hours"
// Discord mentions, #channel names and "quoted names" are never changed. Spelling fixes only touch Sentinel's own
// vocabulary (removed, kicked, channel, yesterday…), so a member called "Kikd" or "Delta" keeps their name.

const FILLER_START = /^(?:(?:yo+|hey+|hi|oi|ok(?:ay)?|bro|dude|man|sentinel|pls|plz|please|um+|uh+|so|ayo|aye|quick q(?:uestion)?)[\s,!.:-]+)+/i;
const FILLER_END = /(?:[\s,]+(?:lol|lmao|lmfao|rofl|pls|plz|please|thx|thanks|ty|tyvm|bro|dude|fr|ngl|tbh|asap|\?\?+|!+))+\s*$/i;

/** Single words: shorthand, text-speak and missing apostrophes. */
const WORDS: Record<string, string> = {
  u: "you", ya: "you", ur: "your", r: "are", y: "why", ppl: "people", peeps: "people", msg: "message", msgs: "messages",
  chan: "channel", chnl: "channel", chnnl: "channel", chanel: "channel", vc: "voice channel", perms: "permissions",
  perm: "permission", privs: "permissions", rn: "right now", atm: "right now", tdy: "today", "2day": "today", tday: "today",
  yday: "yesterday", ystrdy: "yesterday", yest: "yesterday", yesterdy: "yesterday", mins: "minutes", min: "minute", hr: "hour",
  hrs: "hours", wk: "week", wks: "weeks", sec: "second", secs: "seconds", bc: "because", cuz: "because", coz: "because", cos: "because",
  smth: "something", sth: "something", abt: "about", w: "with", wo: "without", cant: "can't", cannot: "can't", dont: "don't",
  didnt: "didn't", doesnt: "doesn't", isnt: "isn't", wasnt: "wasn't", wont: "won't", havent: "haven't", whos: "who's", whats: "what's",
  wats: "what's", wat: "what", wut: "what", wot: "what", im: "I'm", ive: "I've", nick: "nickname", nicks: "nicknames", pfp: "avatar",
  mod: "moderator", mods: "moderators", admin: "administrator", admins: "administrators", srv: "server", svr: "server",
};
/** Phrases, applied in order. Groups ($1) keep the member or channel the player named. */
const PHRASES: [RegExp, string][] = [
  // Took a role or permission away.
  [/\b(?:yeeted|yanked|yoinked|snatched|nabbed|stripped|axed|pulled|took away|took off)\b/gi, "removed"],
  [/\bdemoted\b/gi, "removed a role from"],
  [/\bpromoted\b/gi, "gave a role to"],
  [/\b(?:handed|slapped on|threw on)\b/gi, "gave"],
  // Removed someone from the server.
  [/\b(?:booted|chucked|tossed|threw out|kicked out|got rid of)\b/gi, "kicked"],
  [/\b(?:banhammered|hammered|perma[\s'-]?banned|perma'?d|permabanned)\b/gi, "banned"],
  [/\b(?:muted|silenced|shushed|to'?d|timeouted|put in timeout)\b/gi, "timed out"],
  [/\b(?:nuked|wiped|purged|binned|trashed|deleted)\b/gi, "deleted"],
  [/\b(?:touched|messed with|changed up|fiddled with|tampered with|tweaked|edited up)\b/gi, "changed"],
  [/\bwho did (?:this|that)\b/gi, "who made that change"],
  // Lost or has access.
  [/\b(?:can'?t|can not|no longer can|cannot) (?:see|get in(?:to)?|access|open|view)\b/gi, "lost access to"],
  [/\b(?:got|been|was) locked out of\b/gi, "lost access to"],
  [/\bcan (\S+(?: \S+)?) (?:see|get in(?:to)?|view)\b/gi, "does $1 have access to"],
  [/\bwhat went down\b/gi, "what happened"],
  [/\b(happened|happening|going on|done) 2\b/gi, "$1 to"],
  [/\bwhat'?s the (?:tea|deal|story) (?:with|on)\b/gi, "what happened to"],
  [/\bwhere(?:'?d| did) (.+?) go\b/gi, "what happened to $1"],
  // Time, in the forms Sentinel understands.
  [/\b(?:a )?(?:few|couple(?: of)?|coupla) (?:minutes|mins?) ago\b/gi, "in the last 15 minutes"],
  [/\b(?:like |about )?(?:an|1|one) (?:hour|hr) ago\b/gi, "in the last 2 hours"],
  [/\b(?:a )?(?:few|couple(?: of)?) (?:hours|hrs) ago\b/gi, "in the last 6 hours"],
  [/\b(?:last|lst|past) (?:night|nite)\b|\blastnight\b|\btonight\b/gi, "in the last 24 hours"],
  [/\b(?:earlier(?: today)?|this (?:morning|mornin|afternoon|arvo|evening))\b/gi, "today"],
  [/\b(?:past|last) (?:couple|few) (?:of )?days\b/gi, "last 3 days"],
  [/\b(?:this past|past) (?:week|wk)\b/gi, "last week"],
  [/\b(?:past|last) day\b/gi, "last 24 hours"],
];
/** Sentinel's own vocabulary, for spelling fixes. */
const VOCAB = [
  "removed", "kicked", "banned", "unbanned", "deleted", "changed", "happened", "channel", "channels", "permission",
  "permissions", "access", "nickname", "renamed", "joined", "message", "messages", "edited", "yesterday", "today", "minutes", "hours",
  "moderator", "timeout", "timed", "server", "member", "members", "invite", "invited", "created", "updated", "pinned",
  "threads", "category", "history",
];
function distance(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}
/** "removd" → "removed", "chanel" → "channel", "yesterdya" → "yesterday". Lowercase words of 6+ letters only, so
 * short real words ("rules", "timer") are never "corrected". */
export function fixSentinelSpelling(word: string) {
  if (word.length < 6 || word !== word.toLowerCase() || !/^[a-z]+$/.test(word) || VOCAB.includes(word)) return word;
  let best: string | null = null,
    bestD = 9;
  for (const v of VOCAB) {
    if (Math.abs(v.length - word.length) > 2) continue;
    const dd = distance(word, v);
    if (dd < bestD) {
      bestD = dd;
      best = v;
    }
  }
  return best && (bestD === 1 || (bestD === 2 && word.length >= 8)) ? best : word;
}

/** The whole pass. Protected pieces (mentions, #channels, "quoted names", IDs, links) are set aside first. */
export function sentinelPlainEnglish(text: string) {
  const kept: string[] = [];
  const hold = (m: string) => `\u0000${kept.push(m) - 1}\u0000`;
  let q = String(text ?? "")
    .replace(/https?:\/\/\S+|<[@#][!&]?\d+>|<a?:\w+:\d+>|"[^"]{1,80}"|“[^”]{1,80}”|#[\w-]{2,100}|@[\w.-]{2,32}|\b\d{15,22}\b/g, hold)
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  q = q.replace(FILLER_START, "").replace(FILLER_END, "");
  q = q.replace(/\bw\/o\b/gi, "without").replace(/\bw\//gi, "with ");
  q = q.replace(/[A-Za-z0-9']+/g, (w) => {
    const lower = w.toLowerCase();
    if (WORDS[lower] !== undefined) return WORDS[lower];
    return fixSentinelSpelling(w);
  });
  for (const [re, to] of PHRASES) q = q.replace(re, to);
  q = q.replace(/\s+([?!.,])/g, "$1").replace(/([?!]){2,}/g, "$1").replace(/\s+/g, " ").trim();
  return q.replace(/\u0000(\d+)\u0000/g, (_, i) => kept[Number(i)]);
}
