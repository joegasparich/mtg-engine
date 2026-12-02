- You can find the official rules under ref/MagicCompRules.txt
- Where appropriate, reference the magic rule number in a comment
- Please use enums instead of strings where applicable
- When renaming or replacing an API or card configuration, migrate all callers, definitions, and tests in the same change. Remove obsolete implementations and names. Do not add backward-compatibility code.

# Implementing Cards
- For cards with special frames, see the [card rendering guide](CARD_RENDERING.md) for source assets and layout instructions.
- Compose each card face from a modern Card Conjurer frame and the Scryfall art crop for the selected printing. Use Limited Edition Alpha artwork for the Alpha catalogue and basic lands. Use Limited Edition Beta artwork for Circle of Protection: Black.
- Use current Oracle rules text, types, mana cost, and power/toughness. Keep mana and tap symbols in brace notation. Credit the illustrator of the selected printing. Keep flavour text separate in the catalogue. Omit flavour text and keyword reminder text from every rendered face and preview.
- Implement the smallest possible feature set for each card, but do so in a way that prepares for future game rules/systems
- After implementing cards, rebuild the [Quick Test deck](src/decks/quickTest.ts) around the latest additions. Include enough copies to draw them reliably, the mana to play them, and only the support cards needed to exercise their mechanics. Both players use this list.

## Follow existing patterns
When implementing cards request permission when modifying the engines or doing something that does not follow one of these rules.
- Implement card mechanics using abilities rather than modifying the engine. Add hooks as needed.
- Prefer implement behaviour by interacting with the gameEventManager
- The interactions between abilities and the rest of the codebase should be one way. Engine code should never reference ability parts or keywords
- Add typed game records as cards need them, one outcome at a time. In the same change, emit the record from every path that produces that outcome, migrate all listeners that observe it, and test the relevant rules interactions.
- Prefer not adding new ContinuousEffectKinds, unless absolutely necesarry. 
- If the card has a very unique effect, it's okay to "script" the card with a single bespoke ability part that just handles everything.
- Each ability part should be completely decoupled from other ability parts. They should be atomic and reusable
- When an operation supports both signalled and continuous use, configure one ability part with `continuous: true` for the live mode. The default runs on its input signal. Specify the duration of a resolved effect separately.
- Ability parts can read, store, and modify values to the slate. This allows communication between configured parts.

# Tests
- Add general tests as well as tests for each card under it's set unless that card is just a straightforward creature with Power/Toughness and simple keywords.
