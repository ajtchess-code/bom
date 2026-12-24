/** Built-in playlists: one press in Discord or the dashboard replaces the queue. Edit the list here. */
export type MusicPreset = { id: string; label: string; emoji: string; description: string; tracks: readonly string[] };

// "Artist - Title". Pop, pop-rock and country singalongs everyone in the car knows every word to.
const WHITE_GIRL_MUSIC = `Miley Cyrus - Party in the U.S.A.
Vanessa Carlton - A Thousand Miles
Natasha Bedingfield - Unwritten
Kelly Clarkson - Since U Been Gone
The Killers - Mr. Brightside
Carly Rae Jepsen - Call Me Maybe
Taylor Swift - Love Story
Taylor Swift - You Belong With Me
Taylor Swift - Shake It Off
Taylor Swift - Cruel Summer
Taylor Swift - Blank Space
Taylor Swift - 22
Taylor Swift - We Are Never Ever Getting Back Together
Avril Lavigne - Complicated
Avril Lavigne - Sk8er Boi
Avril Lavigne - Girlfriend
Avril Lavigne - My Happy Ending
Britney Spears - ...Baby One More Time
Britney Spears - Toxic
Britney Spears - Oops!... I Did It Again
Britney Spears - Womanizer
Christina Aguilera - Genie in a Bottle
Christina Aguilera - Fighter
Katy Perry - Teenage Dream
Katy Perry - Firework
Katy Perry - California Gurls
Katy Perry - Hot N Cold
Katy Perry - Roar
Kesha - TiK ToK
Kesha - Your Love Is My Drug
Kesha - We R Who We R
Pitbull feat. Kesha - Timber
Lady Gaga - Bad Romance
Lady Gaga - Just Dance
Lady Gaga - Poker Face
Shania Twain - Man! I Feel Like a Woman!
Shania Twain - That Don't Impress Me Much
Shania Twain - You're Still the One
Carrie Underwood - Before He Cheats
The Chicks - Goodbye Earl
The Chicks - Wide Open Spaces
Gretchen Wilson - Redneck Woman
Jo Dee Messina - Heads Carolina, Tails California
Deana Carter - Strawberry Wine
Kacey Musgraves - Follow Your Arrow
Miranda Lambert - Gunpowder & Lead
Spice Girls - Wannabe
ABBA - Dancing Queen
Cyndi Lauper - Girls Just Want to Have Fun
Madonna - Like a Prayer
Whitney Houston - I Wanna Dance with Somebody (Who Loves Me)
Journey - Don't Stop Believin'
Bon Jovi - Livin' on a Prayer
Neil Diamond - Sweet Caroline
Fleetwood Mac - Dreams
Alanis Morissette - You Oughta Know
Alanis Morissette - Ironic
Natalie Imbruglia - Torn
Sixpence None the Richer - Kiss Me
Michelle Branch - Everywhere
Meredith Brooks - Bitch
The Cranberries - Linger
No Doubt - Just a Girl
Gwen Stefani - Hollaback Girl
Gwen Stefani - The Sweet Escape
Hilary Duff - Come Clean
Hilary Duff - What Dreams Are Made Of
Ashlee Simpson - Pieces of Me
Lindsay Lohan - Rumors
Jessica Simpson - With You
P!nk - So What
P!nk - Get the Party Started
P!nk - Raise Your Glass
Kelly Clarkson - Behind These Hazel Eyes
Kelly Clarkson - Stronger (What Doesn't Kill You)
Miley Cyrus - Wrecking Ball
Miley Cyrus - We Can't Stop
Miley Cyrus - The Climb
Miley Cyrus - Flowers
Hannah Montana - The Best of Both Worlds
Demi Lovato - Cool for the Summer
Selena Gomez & The Scene - Love You Like a Love Song
Icona Pop feat. Charli xcx - I Love It
Ellie Goulding - Lights
Lorde - Royals
Lorde - Green Light
Lana Del Rey - Summertime Sadness
One Direction - What Makes You Beautiful
Backstreet Boys - I Want It That Way
*NSYNC - Bye Bye Bye
Fergie - Glamorous
Cascada - Everytime We Touch
Plain White T's - Hey There Delilah
Paramore - Misery Business
Colbie Caillat - Bubbly
Anna Kendrick - Cups (Pitch Perfect's When I'm Gone)
Olivia Rodrigo - good 4 u
Chappell Roan - Pink Pony Club
Sabrina Carpenter - Espresso
Dua Lipa - Levitating`.split('\n');

export const MUSIC_PRESETS: readonly MusicPreset[] = [
  { id: 'white-girl-music', label: 'White Girl Music', emoji: '💅', description: '100 songs you already know every word to.', tracks: WHITE_GIRL_MUSIC },
];
export const musicPreset = (id: unknown) => MUSIC_PRESETS.find((p) => p.id === id) ?? null;

const lastOpener = new Map<string, string>();
/** Every song in a new order each time, and never the same first song twice in a row. */
export function presetOrder(preset: MusicPreset, random: () => number = Math.random): string[] {
  const songs = [...preset.tracks];
  for (let i = songs.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [songs[i], songs[j]] = [songs[j], songs[i]]; }
  if (songs.length > 1 && songs[0] === lastOpener.get(preset.id)) songs.push(songs.shift()!);
  lastOpener.set(preset.id, songs[0]);
  return songs;
}
