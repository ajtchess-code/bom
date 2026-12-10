# Guild site artwork

The Clash of Clans and Rob Run sections on bandofmisfits.org each expect artwork in this folder. Until a file
is added, the page shows a dashed placeholder naming the file it's waiting for. Add a file with the exact name
below (`.png`, `.webp` or `.jpg`) and it appears on the next page load. No code changes are needed.

The specs are also in `apps/dashboard/lib/siteArt.ts` (`ARTWORK`), which the placeholders read from.

Rules for every piece:

- No text, logos or watermarks in the image. The site adds headings, `#2CU0CLQ9J` and `[BOM]` itself.
- Original characters only. No characters from Clash of Clans, Rob Run or any other game, and no real people.
- Match the game's art style, with a naval pirate theme that ties back to World of Sea Battle.

| File | Size | Where it shows |
| --- | --- | --- |
| `clash-banner` | 1536×1024, landscape | Top of the Clash of Clans section |
| `clash-banner-tall` | 1024×1536, portrait | Same spot on phones |
| `clash-backdrop` | 1536×1024, landscape | Faded behind the clan name and apply box |
| `robrun-banner` | 1536×1024, landscape | Top of the Rob Run section |
| `robrun-banner-tall` | 1024×1536, portrait | Same spot on phones |
| `robrun-crew` | 1536×1024, transparent PNG | On the lime panel beside the [BOM] tag |

## Clash of Clans section

Style reference: Supercell's Clash of Clans key art. Stylized 3D cartoon rendering, chunky exaggerated
proportions, glossy saturated colors, warm lighting with strong rim light.

### clash-banner

```
Stylized 3D cartoon render in the style of a polished mobile strategy game key art: chunky exaggerated proportions, oversized hands and heads, glossy saturated colors, soft warm studio lighting with strong rim light, high detail, playful and action-packed.

Scene: a rowdy crew of original pirate characters sailing a round-hulled wooden galleon with red-and-cream striped sails, mid-battle at sea. A stout captain with a huge auburn braided beard, eyepatch and navy tricorn points a cutlass forward; a gunner in a red bandana and brass goggles fires a bow cannon with a big orange muzzle flash; a burly sailor in a striped shirt hoists a cannonball overhead; a red parrot with a spyglass perches in the crow's nest. A rival ship with torn purple sails takes a hit on the right with a bright explosion, flying splinters and tall white splashes. Bright tropical sky, puffy clouds, turquoise water with chunky foamy waves, a small palm island in the distance.

Camera low and dynamic, ship angled toward the viewer. Keep the left third of the image calmer (sky and water) so text can sit there. Original characters only, no characters from any existing game. No text, no logos, no watermarks.
```

### clash-banner-tall

```
Same style and crew as a stylized 3D cartoon mobile strategy game key art: chunky proportions, glossy saturated colors, warm lighting. A vertical composition: the bearded pirate captain in a navy tricorn stands on the bow of a red-and-cream striped galleon, cutlass raised, with the parrot lookout on the mast above. The bottom half shows the cannon firing at a rival purple-sailed ship with a big explosion, splashes and foamy waves. Keep the top 20% as open sky for text. Original characters only, no characters from any existing game. No text, no logos, no watermarks.
```

### clash-backdrop

```
Soft, low-contrast background illustration in a stylized 3D cartoon mobile-game style. A calm pirate harbor at golden hour: a wooden dock, a lighthouse, moored galleons with furled striped sails, barrels and crates, gentle turquoise water, pastel sky with soft clouds. Dreamy, slightly hazy, light and airy with a cream and warm-gold palette, and large areas of soft empty sky. Nothing busy in the center. It will be faded behind text. No characters, no text, no logos, no watermarks.
```

## Rob Run section

Style reference: Rob Run's concept art. Gritty, semi-realistic digital painting, cinematic dusk light, dusty
desert atmosphere, neon signs. The accent color is acid lime green, #C8FF2E.

### robrun-banner

```
Gritty semi-realistic digital painting in the style of modern heist-game concept art: painterly detail, cinematic dusk lighting, dusty atmosphere, neon signs glowing against a purple-orange sunset sky.

Scene: a run-down desert-coast smugglers' marina. A rusty corrugated-metal dock shack with a flickering neon sign shaped like a skull and crossbones, a weathered pier with burning oil barrels, stacked crates and loot bags. A battered speedboat flying a tattered black skull flag peels away from the pier, its wake spraying, duffel bags of cash piled in the back. Far out on the water, police boat lights flash red and blue. Dry desert hills and a few wind turbines on the horizon, scrubby plants and rocks in the foreground sand.

Wide cinematic composition with the right third calmer for text. Accent color acid lime green (#C8FF2E) appears subtly in the neon and lights. No text, no readable signs, no logos, no watermarks.
```

### robrun-banner-tall

```
Same gritty semi-realistic heist-game concept art style, dusk neon lighting. Vertical composition: a lone figure seen from behind on a weathered wooden pier, a loot duffel over one shoulder and a black skull mask in one hand, looking at a speedboat with a tattered skull flag waiting at the end of the pier. A neon skull sign on a rusty shack glows to one side. Sunset sky over the water, police lights faint on the horizon. Keep the top 20% as open sky for text. Accent color acid lime green (#C8FF2E) in the neon. No text, no readable signs, no logos, no watermarks.
```

### robrun-crew

```
Semi-realistic painted character art in the style of a heist game character lineup poster: detailed faces, cinematic lighting, confident poses, waist-up, five characters standing in a staggered group.

A modern pirate-themed criminal crew, all original fictional people (not real or famous people):
- center, the leader: a sharp black suit over an open patterned gold shirt, a gold skull pendant, a slicked-back ponytail and trimmed goatee, adjusting his cuff
- left: a woman with an undercut and a yellow track jacket, holding a coiled grappling rope and a brass spyglass
- back left: a broad grinning man in a rolled-sleeve maroon shirt, fanning a stack of cash
- back right: a poised woman in a white sleeveless blazer with an emerald choker and gold hoop earrings
- right: a man in a quilted black leather jacket with gold trim, a skull-and-crossbones bandana over his face, holding a flare gun

Fully transparent background (PNG with alpha), no background scenery. No text, no logos, no flags of real countries, no watermarks.
```
