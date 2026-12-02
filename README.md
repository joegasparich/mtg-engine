# MTG Engine

A browser app for playing, drafting, and playtesting Magic: The Gathering.

## What you can do

- Play two- or four-player matches with prebuilt decks, or watch the bots play each other.
- Choose **Commander (EDH)** under **Format** for a four-player match with the original Elder Dragon decks. Each commander starts beside its owner’s library with a tax badge above the card.
- Join a four-player booster draft with three bots, or watch an all-bot draft. Build a deck from your picks and freely available basic lands, then play a free-for-all.
- Watch draft picks and deck plans as they develop. Adjust the pick speed and track token usage and estimated cost.
- Choose how AI opponents make decisions and inspect their plans and explanations. The local playtest log captures decisions and their outcomes.
- Use **Quick Test** to start a two-player playtest with a shared deck list.

## Run locally

Use Node 24 (`nvm use`). The minimum supported version is Node 22.17.

```sh
npm ci
npm start
```

Open the local URL that Vite prints. To enable OpenAI-powered play and drafting, set `OPENAI_API_KEY` in `.env.local` or export it before starting Vite.

See the [architecture guide](ARCHITECTURE.md) for how the app works.
