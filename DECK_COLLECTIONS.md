# Set deck collections

Match setup uses **Deck set** to choose an era and **Deck style** to choose a collection in that era. Each seat draws a different random list from the selected collection in two- and four-player games.

## Research the set

| Style | What to research | How to build |
| --- | --- | --- |
| **Archetypes** | Read official design articles, set primers, faction breakdowns, and draft guides. Check the set's mechanics and card file for signpost cards, enablers, and payoffs. | Start with each supported theme. Use the featured set for the core and most card slots, and use other implemented cards where they improve the curve, mana, or interaction. For sets without planned draft pairs, build around the strongest themes visible in the design. |
| **Meta** | Use tournament reports, published decklists, and metagame breakdowns from the set's release window. For early sets with sparse records, look for contemporary match reports and firsthand retrospectives. Record the event date, format, and relevant rules. | Use the cumulative card pool through the featured set, including the set itself. Include multiple strong strategies documented in that window. Build from full lists when available and credit the pilot and event. Label partial reconstructions and document changes for card availability, deck size, or multiplayer. |

Use the next major release as the end of the research window unless the collection documents a different cutoff. When sources describe a longer era, check that the strategy and its important cards were already present by the selected set. Record set-specific decisions and sources in the set's TypeScript file, with deck-specific notes beside the relevant lists.

## Add a collection

1. Add a set file under [`src/decks`](src/decks/) with both styles. Give each deck a unique name within its collection and use exact catalogue card names with positive integer counts. Write one or two sentences of guidance for the bot playing each deck, covering its game plan and key card interactions. Include at least four distinct lists per style so a four-player game can deal one per seat.
2. Add the set ID to `DeckSet` and the label and both lists to `deckSets` in [`deckCollections.ts`](src/decks/deckCollections.ts). Setup reads the registry for its options.
3. Check each list against the implemented card catalogue. Check Meta cards against the release cutoff, and record the deck size and any copy-count or historical rules adjustments. Prefer an era-appropriate deck size and enough coloured sources for the early plays.
4. Add collection checks alongside [`playtestDecks.test.ts`](src/engine/tests/general/playtestDecks.test.ts). Verify that setup can start both two- and four-player games with distinct decks drawn from each style. During playtests, check that the signature cards work together and that each list can develop a board or close a game.
