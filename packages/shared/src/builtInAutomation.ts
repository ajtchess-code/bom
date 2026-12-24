/** Channel automations that are part of the bot. Admin does not list them, because they cannot be changed there. */
export const HALL_OF_SALT='1535016999779041451';
/** Every message here gets its own thread, whoever sent it. */
export const THREAD_EVERY_MESSAGE=new Set(['1546259650788335617',HALL_OF_SALT]);
/** Reactions that every message in a channel gets: the name of a server emoji, or the emoji's ID. */
export const REACT_EVERY_MESSAGE:Record<string,string[]>={[HALL_OF_SALT]:['salty','1547037051214500052']};
/** A saved rule that adds nothing to what the bot already does in that channel. */
export const builtInCovers=(channelId:string,reactions:unknown[])=>THREAD_EVERY_MESSAGE.has(String(channelId))&&(!reactions.length||String(channelId) in REACT_EVERY_MESSAGE);
