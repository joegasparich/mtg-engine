# Card rendering

Each card face combines three sources. Scryfall supplies the illustration, Card Conjurer supplies the frame, and the engine supplies the text and values. The same renderer feeds the hand, battlefield, hover previews, graveyard, and exile. [Card face renderer](src/ui/cardFace.ts)

## Where to find a frame

Start with the upstream frame pack. Its `src` entries identify the image layers, and its layout defines where the artwork and text sit. A pack can reference assets from several directories. The links below use the same Card Conjurer revision as the frames bundled with this project.

| Face | Image layers | Layout reference |
| --- | --- | --- |
| Standard modern (M15), including lands and creature P/T plates | [Regular M15][m15-assets] | [M15 pack][m15-pack] |
| Modern token with a rules box | [M15 token frames][token-assets] and regular M15 P/T plates | [M15 token pack][token-pack] |
| Planeswalker with loyalty abilities | [Planeswalker frames and loyalty symbols][walker-assets] | [Planeswalker pack][walker-pack] |
| Saga with chapter abilities | [Saga frames, chapter markers, and dividers][saga-assets] | [Saga pack][saga-pack] |
| Battle with a landscape face and defense value | [Battle frames][battle-assets] | [Battle pack][battle-pack] |

For another layout, browse the [frame pack directory][packs] and follow the asset paths into the [frame collection][frames].

Select the token frame using the game object's token status. A token and a Clone copying it can use the same art with different frames. Use the token printing's art crop and illustrator credit. The M15 token pack has an arched art window and a centred gold title. Its printed type line begins with “Token”. When the Scryfall crop includes printed frame edges, set `artCrop.regular` in source-image pixels for the rectangular window. An optional `artCrop.token` can preserve more of the illustration under the arched window. Wasp in `tokens.json` uses both.

## Type and mana symbols

The M15 face uses Beleren Bold for card names and types, MPlantin for rules text, and Beleren Small Caps Bold for power/toughness and artist credits. Load the fonts before measuring text or caching a canvas. [Font loader](src/ui/cardFonts.ts) · [Upstream typefaces][fonts]

Title-bar mana pips have a crisp shadow below them. Inline mana and tap symbols sit flat on the rules box. Basic lands use the five full-colour M15 symbols in `public/frames/m15/basic-mana.webp`, arranged left to right in white, blue, black, red, green order. The current land type selects the symbol. [Upstream land symbols][land-symbols]

Dual lands blend the two M15 land frames in subtype order. Their type line and inline mana symbols follow their current land types.

Record the selected illustration’s set code and rarity in `printing`. The modern frames use rarity-coloured [Card Conjurer expansion symbols][set-symbols], including for Alpha and Beta. Bundle each used variant in `public/set-symbols/<set>-<rarity>.svg`. For tokens, use the emblem on the selected token printing and name the asset with the token set code. Both layouts anchor the symbol to the right of the type line.

Put Oracle wording in the corresponding ability’s `rulesText`, including abilities a card grants and the abilities in each spell mode. Omit reminder text from these definitions. The face draws the abilities in order. Keyword abilities inherit their shared wording. Mark replaceable colour and basic land type words with the templates in [rulesWords.ts](src/rulesWords.ts) so the face follows text-changing effects.

Add keyword explanations to the [shared reminder dictionary](src/keywordReminders.ts). The hover view shows one box per current keyword in ability order.

## Adding a special frame

1. **Choose the illustration.** Set the card definition’s `image_url` to the selected printing’s Scryfall `image_uris.art_crop` and record its `artist`. The Alpha catalogue and basic lands use Limited Edition Alpha. Circle of Protection: Black and Volcanic Island use Limited Edition Beta.
2. **Import the layers.** Take the full-resolution PNGs referenced by the pack, preserve transparency, and encode the layers as WebP under `public/frames/<family>/`. Record the upstream commit and source directory in the [frame credits](public/licenses/cardconjurer.txt). The regular M15 face is 672 × 936 pixels and its P/T plate is a separate 126 × 69 image. Size new overlays from their own pack bounds.
3. **Select and position the frame.** Extend `frameLayers` to select the family from the printed definition and `loadCardFace` to resolve its assets. The regular and token loaders use `frames/m15/` and `frames/token-m15/`. In `CardFace.paint`, fit the art behind the frame opening and give each printed field its own bounds. Scale the pack’s fractional x and width by the face width, and y and height by the face height. Check the pack’s orientation for landscape layouts. [Renderer](src/ui/cardFace.ts)
4. **Render values that can change.** Add each new displayed value to `faceValues`, compare it in `sameFace`, and paint it over the appropriate layer. This lets a loyalty or defense value update while the frame stays cached. Use Oracle text and brace notation for inline mana and tap symbols. Keep keyword reminders and flavour text off the face and previews. [Rules text](src/ui/cardRulesText.ts) · [Symbols](src/ui/cardSymbols.ts)
5. **Verify the layout.** Cover frame selection and a change to the new value in the [card artwork tests](src/ui/tests/cardArtwork.test.ts). Run `npm run check`. With `npm start`, inspect the card at hand size and in an enlarged preview. Check the art crop, longest rules line, and alignment of any stat or chapter marker.

[m15-assets]: https://github.com/Investigamer/cardconjurer/tree/2fcddba8966156d484cedf54d8214996748dd5e1/img/frames/m15/regular
[m15-pack]: https://github.com/Investigamer/cardconjurer/blob/2fcddba8966156d484cedf54d8214996748dd5e1/js/frames/packM15Regular-1.js
[walker-assets]: https://github.com/Investigamer/cardconjurer/tree/2fcddba8966156d484cedf54d8214996748dd5e1/img/frames/planeswalker
[walker-pack]: https://github.com/Investigamer/cardconjurer/blob/2fcddba8966156d484cedf54d8214996748dd5e1/js/frames/packPlaneswalkerRegular.js
[saga-assets]: https://github.com/Investigamer/cardconjurer/tree/2fcddba8966156d484cedf54d8214996748dd5e1/img/frames/saga
[saga-pack]: https://github.com/Investigamer/cardconjurer/blob/2fcddba8966156d484cedf54d8214996748dd5e1/js/frames/packSagaRegular.js
[battle-assets]: https://github.com/Investigamer/cardconjurer/tree/2fcddba8966156d484cedf54d8214996748dd5e1/img/frames/m15/battle
[battle-pack]: https://github.com/Investigamer/cardconjurer/blob/2fcddba8966156d484cedf54d8214996748dd5e1/js/frames/packBattle.js
[packs]: https://github.com/Investigamer/cardconjurer/tree/2fcddba8966156d484cedf54d8214996748dd5e1/js/frames
[frames]: https://github.com/Investigamer/cardconjurer/tree/2fcddba8966156d484cedf54d8214996748dd5e1/img/frames
[fonts]: https://github.com/Investigamer/cardconjurer/tree/2fcddba8966156d484cedf54d8214996748dd5e1/fonts
[land-symbols]: https://github.com/Investigamer/cardconjurer/tree/2fcddba8966156d484cedf54d8214996748dd5e1/img/frames/m15/basics
[set-symbols]: https://github.com/Investigamer/cardconjurer/tree/2fcddba8966156d484cedf54d8214996748dd5e1/img/setSymbols/official

[token-assets]: https://github.com/Investigamer/cardconjurer/tree/2fcddba8966156d484cedf54d8214996748dd5e1/img/frames/token/m15/regular
[token-pack]: https://github.com/Investigamer/cardconjurer/blob/2fcddba8966156d484cedf54d8214996748dd5e1/js/frames/packTokenRegularM15.js
