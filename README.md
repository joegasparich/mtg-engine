# MTG Engine

A Magic: The Gathering engine with a PixiJS browser frontend.

For an overview of the engine and frontend systems, see [Architecture](ARCHITECTURE.md).

For frame sources and instructions on adding special card layouts, see [Card rendering](CARD_RENDERING.md).

Choose **Alpha/Beta**, **Arabian Nights**, **Antiquities**, **Revised**, or **Legends** under **Deck set** in match setup. Each player receives a different themed deck from that set. The four Revised decks use only Revised cards and feature Kird Ape, Serendib Efreet, The Rack, and Atog. The six Legends decks feature Kobolds, Auras, black life drain, multicoloured legends, flying creatures, and rampage. See [Set deck collections](DECK_COLLECTIONS.md) for guidance on adding future sets.

## Commander

Choose **Commander (EDH)** under **Format** for a four-player free-for-all. Pick an Elder Dragon to play against three bots, leave the pick on **Random**, or watch four bots play. Each of the five 100-card decks uses the implemented cards from Alpha through Legends and follows modern Commander deck rules. Each commander starts beside its owner’s library, with the recast tax above the card. Click your commander when its slot highlights to cast it. Each player’s status tracks combat damage received from each commander. [Wizards’ Commander rules](https://magic.wizards.com/en/rules)

## Booster Draft

Choose **Booster Draft** under **Format**. The four-seat pod supports one human and three bots or four bots. Everyone opens the same set each round, takes one card privately, and passes the rest. Passing alternates left and right, with a review of your own picks between packs. Build a deck of at least 40 cards using your picks and freely available basic lands, then play a four-player free-for-all. [Wizards’ Booster Draft rules](https://magic.wizards.com/en/formats/booster-draft)

The default of two Beta packs and two Arabian Nights packs gives each player 46 picks. The Beta packs provide a broader card pool and the Arabian Nights packs add variety. Legends and each early core set are available as three-pack drafts for 45 picks. The standalone Arabian Nights and Antiquities drafts each open six packs for 48 picks. Drafting existed in early Magic, but sets were first designed for Limited with Mirage. Wizards later used Beta packs for a Rochester Draft exhibition. [Mark Rosewater’s account of early Limited](https://magic.wizards.com/en/news/making-magic/30-years-part-1) · [Wizards’ Beta Rochester Draft](https://www.youtube.com/watch?v=2rGoY4A4isg)

Alpha, Beta, Unlimited, and Revised packs have 11 common, three uncommon, and one rare slot. Basics can occupy any of those slots in Alpha, Beta, and Unlimited. Revised has basics on the common and uncommon sheets and omits its three ante cards. Arabian Nights and Antiquities packs have six common-sheet and two uncommon-sheet slots. The generators sample weighted sheet positions. Antiquities combines the weights of art variants under each card's selected printing and omits Bronze Tablet. [Alpha](https://www.lethe.xyz/mtg/collation/lea.html) · [Beta](https://www.lethe.xyz/mtg/collation/leb.html) · [Unlimited](https://www.lethe.xyz/mtg/collation/2ed.html) · [Arabian Nights](https://www.lethe.xyz/mtg/collation/arn.html) · [Antiquities](https://www.lethe.xyz/mtg/collation/atq.html) · [Revised](https://www.lethe.xyz/mtg/collation/3ed.html)

Legends packs contain 11 commons, three uncommons, and one rare. Each pack independently draws its uncommons from one of the original two sheet groups. The rare pool omits the two ante cards. [Legends](https://www.lethe.xyz/mtg/collation/leg.html)

During drafting and deckbuilding, each bot sends its own picks, mana curve, and current pack when available to the selected **Responses model**. Bots know they can add unlimited free basic lands after drafting. Each bot updates its deck plan as it drafts and reads the latest version for its next pick and final build. In **Bots only** mode, each bot’s plan appears beside its pack. Local draft bots fill in when the model is unavailable. Once the game starts, gameplay bots use the selected **AI mode** and the normal playtest server.

In **Bots only** mode, the draft table shows all four packs fanned like hands and each bot’s full card faces stacked by card type. Hover any visible card to enlarge it. The mana curve counts nonland picks by mana value and follows the main-deck selection during deckbuilding. The draft counter totals AI tokens and estimated cost for picks and deck construction. **Pick speed** sets the time each pick stays on screen. The draft waits longer when a player or model still needs to choose.

## Development

Use Node 24 (`nvm use`); the minimum supported version is Node 22.17.

Install dependencies with `npm ci`. To play against OpenAI, set `OPENAI_API_KEY` in the project’s `.env.local` or export it in the shell that starts Vite. Run `npm start` and open the local URL it prints. Choose two or four players and either play against the bots or watch a bots-only game. Each bot has a name and sees its own hand. All seats choose their opening hands concurrently. Under **AI mode**, select Decisions, Dynamic, or Responses. **Responses model** selects Luna or Sol for calls to the Responses API. Dynamic uses Responses directly when choosing attackers or blockers. For other choices it starts with Decisions, which can select **Think harder** to hand the choice to Responses. Responses uses medium reasoning for main phases, combat declarations, and responses to opposing actions. Routine non-main step openings and combat damage use Decisions, which can hand a difficult choice back to the selected model. Responses can leave timing and resource plans in a per-game scratchpad that Decisions reads on later choices. Expand **AI scratchpad (testing)** to read the current plan or **AI explanations (testing)** to review past choices. Each later request includes the explanations from this game. Forced moves resolve locally. If a request fails, the game pauses at that decision and shows a retry button.

The local playtest saves the latest game to `logs/latest-game.jsonl`. Opening draws and a skipped opening main phase stay in memory. The first public play, declared attack or block, or start of the second turn creates the file and replaces the previous game. Each decision ID links the AI’s actual prompt, legal choices and payment previews to the returned choice and whether the engine accepted it. Forced decisions and errors are recorded too.

- `npm run check`: type checking, lint, and all tests.
- `npm test`: tests in watch mode.
- `npm run build`: create a production build in `dist/`.
- `npm run preview`: serve the production build locally.

The local Vite development and preview servers provide the credentialed `POST /api/decisions` and `POST /api/draft` routes. A separately hosted build needs a server for those routes to play and draft against OpenAI. Card artwork loads from Scryfall.

To set breakpoints in VS Code, start the dev server and select **Debug browser app**. **Debug tests** runs Vitest under the debugger.

See [AUDIT.md](AUDIT.md) for historical findings and remaining cleanup priorities.
