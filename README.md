# MTG Engine

A Magic: The Gathering engine with a PixiJS browser frontend.

For an overview of the engine and frontend systems, see [Architecture](ARCHITECTURE.md).

For frame sources and instructions on adding special card layouts, see [Card rendering](CARD_RENDERING.md).

Choose **Alpha/Beta** or **Arabian Nights** under **Deck set** in match setup. Each player receives a different themed deck from that set. See [Set deck collections](DECK_COLLECTIONS.md) for guidance on adding future sets.

## Development

Use Node 24 (`nvm use`); the minimum supported version is Node 22.17.

Install dependencies with `npm ci`. To play against OpenAI, set `OPENAI_API_KEY` in the project’s `.env.local` or export it in the shell that starts Vite. Run `npm start` and open the local URL it prints. Choose two or four players and either play against the bots or watch a bots-only game. Each bot has a name and sees its own hand. All seats choose their opening hands concurrently. Under **AI mode**, select Decisions, Dynamic, or Responses. **Responses model** selects Luna or Sol for calls to the Responses API. Dynamic uses Responses directly when choosing attackers or blockers. For other choices it starts with Decisions, which can select **Think harder** to hand the choice to Responses. Responses uses medium reasoning for main phases, combat declarations, and responses to opposing actions. Routine non-main step openings and combat damage use Decisions, which can hand a difficult choice back to the selected model. Responses can leave timing and resource plans in a per-game scratchpad that Decisions reads on later choices. Expand **AI scratchpad (testing)** to read the current plan or **AI explanations (testing)** to review past choices. Each later request includes the explanations from this game. Forced moves resolve locally. If a request fails, the game pauses at that decision and shows a retry button.

The local playtest saves the latest game to `logs/latest-game.jsonl`. Opening draws and a skipped opening main phase stay in memory. The first public play, declared attack or block, or start of the second turn creates the file and replaces the previous game. Each decision ID links the AI’s actual prompt, legal choices and payment previews to the returned choice and whether the engine accepted it. Forced decisions and errors are recorded too.

- `npm run check`: type checking, lint, and all tests.
- `npm test`: tests in watch mode.
- `npm run build`: create a production build in `dist/`.
- `npm run preview`: serve the production build locally.

The local Vite development and preview servers provide the credentialed `POST /api/decisions` route. A separately hosted build needs a server for that route to play against OpenAI. Card artwork loads from Scryfall.

To set breakpoints in VS Code, start the dev server and select **Debug browser app**. **Debug tests** runs Vitest under the debugger.

See [AUDIT.md](AUDIT.md) for historical findings and remaining cleanup priorities.
