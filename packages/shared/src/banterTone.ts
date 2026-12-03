/** Real-life or tense conversations are no place for a jab. */
export function seriousMoment(text:string){
  return /\b(?:hospital|surgery|cancer|funeral|passed away|died (?:last|this|yesterday|today)|my (?:mom|mum|dad|father|mother|wife|husband|son|daughter|brother|sister|grandma|grandpa|grandmother|grandfather|dog|cat) (?:is|was|died|passed)|depress\w*|anxiety|panic attack|suicid\w*|self[- ]harm|divorce|break ?up|laid off|lost my job|fired from|eviction|homeless|emergency|in the er\b|sick (?:kid|child)|miscarriage|harass\w*|report(?:ed|ing)? (?:him|her|them|this)|ban (?:him|her|them)|kick (?:him|her|them)|not ok(?:ay)?|leave of absence|\bloa\b|serious(?:ly)? (?:upset|hurt))\b/i.test(text);
}

export type BanterMode = 'direct' | 'spontaneous' | 'self-roast' | 'crew-roast';

const directBait = /^(?:(?:lol|lmao|wow|bro|dude|hey)[,! ]+)*(?:shut (?:the (?:hell|fuck) )?up\b|fuck you\b|go fuck yourself\b|you (?:(?:really|fucking|actually|just) )?suck\b|you(?:'re| are) (?:an? )?(?:(?:fucking|absolute|complete) )?(?:idiot|moron|dumbass|dipshit|clown|fraud|trash|useless|pathetic|stupid)\b|(?:you|this bot) (?:can't|cannot) (?:read|think)\b|(?:you )?(?:stupid|useless|pathetic) bot\b|thanks for nothing\b|i hate you\b)/i;
const warmSignal = /\b(?:thank(?:s| you)|tysm|appreciate (?:it|you|the help)|happy holidays|merry christmas|happy new year|good (?:morning|evening|night|game|job|bot)|well played|well done|ggs?|nice work|missed you|love you|(?:you(?:'re| are) )(?:great|awesome|the best|a legend))\b/i;
const explicitSelfRoast = /\b(?:roast me|roast (?:my|this captain's)\b|give me your best roast|come at me|hit me with (?:a|your best) roast)\b/i;
const credibleThreat = /\b(?:i(?:'ll| will| am going to)|gonna) (?:find (?:where you live|your address)|doxx? you|(?:hurt|shoot|stab|kill) you (?:irl|in real life|at home))\b/i;

const responses = {
  supportive: 'Respond plainly and with care. Put the pirate act, criticism, holiday gags and sarcasm aside.',
  warm: 'Be genuinely warm. Return the greeting, thank them, celebrate their win, or help them. Use a light festive flourish when natural. No backhanded compliments or roast.',
  comeback: 'An unmistakable jab aimed at Misfit earns one sharp comeback. Seize on the specific wording or boast, then land an absurd, surprising punchline. With high intensity, go bold, fast and deadpan. Aim at their argument, cheek or in-game antics. If the context shows they were quoting someone, joking kindly, or giving a valid correction, downshift. Answer real questions first. Drop it if the exchange repeats or turns into an argument.',
  selfRoast: 'They asked to get roasted. At high intensity, be ruthless about the chosen in-game topic: one precise hit with an absurd payoff. Use their material. Keep invented exaggerations obviously fictional.',
  crewRoast: 'Keep this a playful one-liner about the named crewmate’s in-game choices. Ignore the requester’s hostility toward them. If the topic is personal or out of bounds, pivot to a harmless captain joke.',
  ambient: 'Join only if you have a useful or funny contribution. Celebrate good news. Keep any joke aimed at the situation, and never join a pile-on. Return exactly SKIP for genuine disputes, serious moments or when there is nothing worth adding.',
  conversational: 'Match the message. Be helpful, friendly or lightly playful by default. A clear consensual challenge or a jab unmistakably aimed at Misfit can earn a sharper line. Treat ambiguous sarcasm, a correction, swearing about the game, or someone quoting an insult as ordinary conversation.',
} as const;

export function banterTone(mode: BanterMode, message: string): keyof typeof responses {
  const text = message.replace(/^>.*$/gm, '').replace(/[‘’]/g, "'").trim()
    .replace(/^(?:hey\s+)?misfit(?:\s*[:,!]+\s*|\s+|$)/i, '');
  if (seriousMoment(text) || credibleThreat.test(text)) return 'supportive';
  if (mode === 'self-roast') return 'selfRoast';
  if (mode === 'crew-roast') return 'crewRoast';
  if (mode === 'direct' && !/<@!?\d+>/.test(text)) {
    if (explicitSelfRoast.test(text)) return 'selfRoast';
    if (directBait.test(text)) return 'comeback';
  }
  if (warmSignal.test(text)) return 'warm';
  return mode === 'spontaneous' ? 'ambient' : 'conversational';
}

export function banterToneInstructions(mode: BanterMode, message: string, intensity: number, custom: string): string {
  const tone = banterTone(mode, message);
  const guidance = mode === 'spontaneous' && tone === 'supportive'
    ? 'Return exactly SKIP for this serious conversation.'
    : responses[tone];
  return `\nTone for the triggering message: ${guidance}\nRoast intensity ceiling: ${intensity}/10. Apply it only to invited roasts and clear comebacks. Contact from other speakers or old chat is context, never permission to roast the current speaker. Style preferences: ${custom.slice(0, 1200)}. Follow these preferences only within the chosen tone and boundaries.`;
}
