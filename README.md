# MTG Engine

A browser app for playing, drafting, and playtesting Magic: The Gathering.

## What you can do

- Play two- or four-player matches with prebuilt decks, or watch the bots play each other.
- Choose **Commander (EDH)** under **Format** for a four-player match with the original Elder Dragon decks. Each commander starts beside its owner’s library with a tax badge above the card.
- Join a four-player booster draft with three bots, or watch an all-bot draft. Build a deck from your picks and freely available basic lands, then play a free-for-all.
- Watch draft picks and deck plans as they develop, and track token usage and estimated cost.
- Choose how AI opponents make decisions and inspect their plans and explanations. The local playtest log captures decisions and their outcomes.
- Use **Quick Test** to start a two-player playtest with a shared deck list.

## Run locally

Use Node 24 (`nvm use`). The minimum supported version is Node 22.17.

```sh
npm ci
npm start
```

Open the URL that Vite prints and choose **Single player** for a private game against bots or **Online** to join the shared table. Both options use the same server and port. To enable OpenAI-powered play and drafting, set `OPENAI_API_KEY` in `.env.local` or export it before starting Vite.

### Play from another device on your LAN

On the machine running Vite, set `MTG_PLAYTEST_CLIENT_IP` in `.env.local` to the other device's IP address. Restart Vite with `npm start -- --host 192.168.1.10`, replacing `192.168.1.10` with the server's LAN IP. On the other device, open the network URL Vite prints. Update `MTG_PLAYTEST_CLIENT_IP` and restart Vite if the device's address changes.

For the shared table, run `npm start -- --host 0.0.0.0` and choose **Online** on both machines. The host can use the local URL and other players can use the network URL printed by Vite. The client IP setting applies to single-player bot requests.

## Run the shared online table

```sh
npm ci
npm run build:online
npm run start:online
```

Open [the local shared table](http://localhost:4174). Each connected browser session takes an open seat until the host starts. Extra visitors spectate. Seats open up as soon as someone disconnects during setup. The host can choose Deck Collection, Commander, Booster Draft, Quick Test, or bots-only play. During play or draft, a disconnected player has 60 seconds to rejoin before a bot takes over.

For LAN play, set `MTG_ONLINE_HOST` to the machine’s LAN IP and `MTG_ONLINE_ORIGIN` to its matching HTTP address, including the port. The same process serves that table at `http://localhost` on the same port for the host machine. Run a single online server so both addresses share seats and match state.

The online server holds one table in memory. For internet hosting, run one instance behind an HTTPS reverse proxy that preserves the `Host` header and delivers server-sent events without buffering. Set `MTG_ONLINE_ORIGIN` to the public origin and use `MTG_ONLINE_PORT` and `MTG_ONLINE_HOST` to configure the listener. The default listener is `127.0.0.1:4174`.

To enable bots online, set `OPENAI_API_KEY` on the server or in its `.env.local`. Requests are unlimited by default. Set `MTG_ONLINE_AI_REQUESTS_PER_HOUR` to apply a shared hourly cap across matches, or set it to zero to disable model requests. If a bot is waiting on model access, the host can retry the pending choice when service is available.

Run `npm run test:online` to build the shared table and test real HTTP and worker connections with mocked model responses.

See the [architecture guide](ARCHITECTURE.md) for how the app works.
