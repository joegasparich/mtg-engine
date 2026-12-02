# Set deck collections

Each set has one collection of themed decks. **Deck set** in match setup selects the collection. In two- and four-player games, each seat gets a different random deck from it.

## Research the set

Start with official design articles, set primers, faction breakdowns, and draft guides where available. Check the implemented card file for each theme’s signpost cards, enablers, and payoffs. For sets released before draft archetypes were designed, use recurring mechanics, creature types, and themes from the setting.

Build around the featured set and use its cards for most nonbasic slots. Draw on earlier implemented sets for mana fixing, curve support, and interaction. Record sources, the card-pool cutoff, and any deck size or copy-count decisions in the set’s TypeScript file. Keep deck-specific notes beside their lists.

## Add a collection

1. Add a file under [`src/decks`](src/decks/) with at least four distinct lists. Give each deck a unique name, use exact catalogue card names and positive integer counts, and write one or two sentences of bot guidance that cover the game plan and key interactions.
2. Add the set ID to `DeckSet` and register the label and deck list in [`deckCollections.ts`](src/decks/deckCollections.ts). Match setup takes its options from this registry.
3. Check every list against the implemented card catalogue and the set’s card-pool cutoff. Choose an era-appropriate deck size and provide enough coloured mana sources for early plays.
4. Add catalogue checks alongside [`playtestDecks.test.ts`](src/engine/tests/general/playtestDecks.test.ts) and verify that two- and four-player setup deals distinct decks. Playtest the lists to check that they can develop a board, that the signature cards work together, and that each list has a way to close the game.
