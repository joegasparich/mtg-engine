# MTG Engine architecture

The TypeScript engine owns the game state and enforces the rules. The PixiJS frontend renders that state and collects player input. Card definitions configure reusable ability parts that supply card-specific behavior.

## Actions, abilities, effects, and events

| Concept | What it does | Example |
| --- | --- | --- |
| **Player action** | Handles a player's intent and validates whether they can act. | `PlayerAction_PlayCard` asks for any required targets, pays mana, and submits a cast event. |
| **Ability** | Defines what a spell or permanent can do, when it does it, and which parts implement it. | A basic land has an activation part for the tap cost and an effect part for adding mana. |
| **Effect** | Carries out a resolving instruction or applies an ongoing grant, restriction, or exception. | A draw effect queues a draw event. |
| **Game event** | Represents a proposed operation, a legality check, or a notification. Successful operations publish what happened. | `GameEvent_ChangeCardZone` moves a card. `GameEvent_CheckTarget` checks a proposed target. `GameEvent_StepStart` announces a step. |

When a player casts a spell, the play action submits a cast event to put it on the stack. Once all players pass priority in succession, the spell resolves and its ability parts carry out its instructions. An untap, a turn-based draw, and paying a tap cost enter the event manager directly as rules operations. Combat declaration actions edit the pending attack and block assignments through the combat system. [Play action](src/engine/actions/PlayerAction_PlayCard.ts) · [Event manager](src/engine/events/GameEventManager.ts)

## How abilities work

- **Definitions and instances.** `CardDef` and `AbilityDef` describe cards and abilities. `makeAbility` instantiates registered parts from their JSON configuration. Keyword definitions supply shared parts, and `SimpleAura` expands into targeting, attachment, and Aura resolution parts. [Definitions](src/defs.ts) · [Ability factory](src/engine/abilities/index.ts) · [Keyword abilities](keyword_abilities.json)
- **Parts, signals, and slate.** Each part handles a task such as validating a target, paying an activation cost, listening for a trigger, or producing an effect. Parts communicate through named signals and the ability's `slate`, which stores values such as `THIS` and selected objects. For example, Armageddon selects lands into `LANDS` on `SPELL_RESOLVE` and fires `DESTROY_LANDS`. The destruction part reads `LANDS` when it receives that signal. [Ability](src/engine/abilities/Ability.ts) · [Armageddon configuration](cards_lea.json#L27)
- **Timing.** Resolving spells fire `SPELL_RESOLVE`. Activated abilities pay their costs before going on the stack, and mana abilities resolve immediately. Triggered abilities listen to performed events, capture their inputs, and wait to go on the stack. Static parts register continuous effects while their source is in the applicable zone. [Stack](src/engine/Stack.ts) · [Activation event](src/engine/events/GameEvent_ActivateAbility.ts) · [Trigger parts](src/engine/abilities/parts/trigger) · [Continuous effect part](src/engine/abilities/parts/AbilityPart_ContinuousEffect.ts)
- **Special actions.** Guardian Angel gives its controller a permission stored on `Game` until cleanup. The permission holds an ability instance with the original recipient in its slate. Taking the action at priority checks and pays its cost through the activation part, then fires the effect immediately under rule 116. [Game](src/engine/Game.ts) · [Guardian Angel](src/engine/abilities/parts/bespoke/AbilityPart_Effect_GuardianAngel.ts)

## How effects run

**One-shot effects** carry the originating ability into the events they produce. `emit` queues an event, `performImmediate` applies it inline, and `performSimultaneous` applies the whole batch before notifying listeners. Ancestral Recall queues a draw instruction and each individual draw reads the current top card. Armageddon destroys all affected lands in one batch. See rules 609.1, 610.1, 121.2, and 608.2f. [Effects system](src/engine/effects/EffectSystem.ts) · [Draw events](src/engine/events/GameEvent_DrawCard.ts)

**Continuous effects** can come from a static ability or from a resolving spell or ability. A static grant follows its current recipients and ends when its source stops supplying it. A grant created on resolution lasts for its specified duration. See rules 611.2–3 and 514.2. [Continuous effect part](src/engine/abilities/parts/AbilityPart_ContinuousEffect.ts) · [Ability grants](src/engine/abilities/parts/AbilityPart_GrantAbility.ts)

Use one ability part when the same operation can run on a signal or continuously. The default mode runs on `inSignal` and captures its inputs then. Set `continuous: true` for a static ability that follows the current game state. For a resolved effect with a limited lifetime, specify `duration` separately. For example, Giant Growth captures its target on resolution and uses `UntilEndOfTurn`. Aspect of Wolf continuously counts Forests and recalculates both bonuses. [Slate values](src/engine/abilities/parts/AbilityPart_SlateValue.ts) · [Permanent effects](src/engine/abilities/parts/AbilityPart_PermanentEffect.ts)

### Continuous effect kinds

`ContinuousEffectKind` tells the engine how to apply a continuous effect. [Effect kinds](src/engine/effects/EffectSystem.ts)

| Kind | What it does |
| --- | --- |
| `EventCheck` | Registers a `check` callback. It can veto an event with `removeWhere`, substitute one with `replace`, or add one with `add`. A check can also update event data. Banding changes who assigns combat damage by setting the player on the damage assignment check. [Banding](src/engine/abilities/parts/AbilityPart_Banding.ts) |
| `CheckOverride` | Registers an `allow(event, source)` callback that can preserve an event when a check tries to remove or replace it. `CheckSource` identifies the object and can also carry its keyword and exact ability instance. |
| `AbilityGrant` | Grants an ability to a fixed list or a live selection of permanents. Each recipient keeps its ability instance while it qualifies. A continuous grant part can save those instances to its slate for another part to read. [Ability grants](src/engine/effects/EffectSystem.ts) |
| `Layered` | Captures the recipients of a resolving characteristic or control change. Its contributions run in the specified layers and sublayers. |
| `DamageEffect` | Registers a damage prevention or redirection rule. The affected player or permanent's controller chooses the order of competing rules and allocates limited effects among simultaneous sources. [Damage resolver](src/engine/effects/DamagePrevention.ts) |

### Characteristics and control

Card getters read a shared evaluation of objects in CR 613 order. A static ability part supplies a selection and one or more layer changes. Each change captures its operands from the current layer, then applies its instruction to a fresh snapshot. Keep game actions and listener registration out of these functions. Changes to collections replace the collection. Dependency checks compare the operation function and its operands. Reuse the same function for the same operation and capture variable inputs as operands. A fixed bonus then remains the same instruction when the starting power changes. [Layer evaluator](src/engine/effects/Layers.ts)

Static selections are live between evaluations. Within an evaluation, all components of an effect use the objects selected in its first applicable layer (613.6). Parts of the same ability can share a slate selection key for this purpose. Within a sublayer the evaluator checks whether another effect changes an instruction, its recipients, or its existence, and reevaluates after each application (613.8). Copy replacements read the result of layer 1. [Layer tests](src/engine/tests/general/layers.test.ts)

Animate Artifact shows how one selection feeds changes in multiple layers. The ability part selects the enchanted noncreature artifact. Its layer changes add the creature type and then set power and toughness from mana value. [Animate Artifact implementation](src/engine/abilities/parts/bespoke/AbilityPart_AnimateArtifact.ts) · [Layer changes](src/engine/abilities/ArtifactAnimation.ts)

The event manager reconciles effective ability subscriptions and battlefield controller partitions before publishing a committed batch. Death triggers can capture the pre-batch state. A characteristic read during preview or rendering never installs a listener. [Game objects](src/engine/GameObject.ts) · [Event manager](src/engine/events/GameEventManager.ts)

### Event check phases

| Phase | When it runs | What it is used for |
| --- | --- | --- |
| `Proposal` | When events are submitted for execution or checked through `checkEvent()`. | Applies ordinary checks, such as defender restrictions and target legality. |
| `PreviewCommit` | In `checkEvent()` after the proposal survives. Runs checks registered with `beforeCommit: true` and sets `check.committing` to `false`. | Predicts whether an event would go through with the current game state. A damage preview can report prevention while leaving a shield available. |
| `Commit` | Immediately before each event is performed. Runs the same `beforeCommit` checks and sets `check.committing` to `true`. | Applies checks that depend on execution order or spend an effect, such as regeneration. |

The UI gets available actions and validates targets through engine methods. Attack, block, and target legality checks call `checkEvent()` and are handled by `Proposal` today. For damage, `checkEvent()` also previews prevention. When damage commits, the prevention system reduces the pending damage and spends shields under rules 615.7–8. [Player actions](src/engine/actions/PlayerActionManager.ts) · [Target checks](src/engine/abilities/parts/AbilityPart_Target.ts) · [Event manager](src/engine/events/GameEventManager.ts) · [Damage prevention tests](src/engine/tests/general/damagePrevention.test.ts)

### How cards intercept and override events

1. When a Wall is proposed as an attacker, `CombatManager.canAttack` checks its controller, zone, type, and tapped status, then checks a `GameEvent_DeclareAttacker`. [Combat manager](src/engine/CombatManager.ts)
2. The Wall's defender ability tries to remove that event. A removed declaration fails the legality check. See rule 702.3b. [Defender](src/engine/abilities/parts/AbilityPart_Defender.ts)
3. Animate Wall allows the event to survive that veto when the source of the check is defender on the creature it currently enchants. The exception applies only to that attack declaration and that restriction under rule 609.4. [Animate Wall override](src/engine/abilities/parts/AbilityPart_CanAttackWithDefender.ts) · [Comprehensive Rules](ref/MagicCompRules.txt)

Black Ward's attachment override reads the protection grant from the slate and exempts the Ward's current attachment from that instance. A separate instance of protection can still make the Aura fall off. See rule 702.16n. [Ward attachment override](src/engine/abilities/parts/AbilityPart_KeepGrantingAuraAttached.ts)

## How the event queue works

`addEvent` and `addEvents` append to the pending queue and run `Proposal` checks on it. If the event loop is idle, it starts draining immediately. The loop takes the pending events as a batch and runs them in order. Events queued during that batch wait for the next pass. When an event succeeds, the manager calls its `onPerformed` listeners and then its `then` callback. [Event manager](src/engine/events/GameEventManager.ts)

Use `onGamePerformed(type, callback, options)` for subscriptions owned by the current game. It returns a function that cancels the subscription. Use `matches` to filter events, and set `once` to detach the callback on its first match. Starting a new game drops these subscriptions. A subscription created during notification starts observing with the next event or simultaneous batch. [Event manager](src/engine/events/GameEventManager.ts)

For look-back triggers under rule 603.10a, `captureBeforeBatch` saves the listener's state before any event in the batch performs. A successful event delivers that state to the callback even if the source retired during the batch. The death trigger listens for `ChangeCardZone` and matches moves from the battlefield to a graveyard. [Zone changes](src/engine/events/GameEvent_ChangeCardZone.ts) · [Death trigger](src/engine/abilities/parts/trigger/AbilityPart_Trigger_Dies.ts)

Blaze of Glory uses a one-shot `Cleanup` subscription to revoke its grant alongside marked damage removal under rule 514.2. An ability that triggers on a later event uses its subscription to queue a stack object with `Stack.abilityTriggered`. Delayed triggers capture their source and controller when created under rule 603.7. When several events match simultaneously, rule 603.7b can require the controller to choose the event. [Stack](src/engine/Stack.ts) · [Comprehensive Rules](ref/MagicCompRules.txt)

The loop checks for work from top to bottom.

1. **Queued events.** Drain any new batch first, including choice submissions. While damage prevention choices are pending, process those choice events until the damage batch can commit. A pending resolution or combat damage choice pauses the loop once its queue is empty.
2. **`onResolved` follow-ups.** Run callbacks scheduled to follow queued events.
3. **`continueResolution` callbacks.** Advance the current spell or ability to its next instruction.
4. **Game state checks.** Finish any current stack resolution, perform applicable state-based actions until stable, and put waiting triggers on the stack. [Game state checks](src/engine/Game.ts)
5. **`onIdle` callbacks.** Start work that needs a settled game state, such as resolving the next object on the stack or advancing a step. [Stack](src/engine/Stack.ts) · [Turn progression](src/engine/Game.ts)
6. **Automatic progression.** Confirm an empty combat declaration or pass priority if the player has no available action other than mana abilities. **Skip priority** passes every optional priority window, including when **Smart priority** is checked. With only **Smart priority** enabled, a matching action holds priority. With both off, any available non-mana action holds priority. The All tag matches any phase. Removal matches any phase unless its only legal targets are creatures the player controls. Phase lists match the current phase. The turn player still confirms both main phases and the end of the turn. [Turn progression](src/engine/Game.ts)

After each `onResolved`, `continueResolution`, or `onIdle` callback, the loop starts again at the top of the list. Balance schedules its next instruction with `continueResolution` so it counts cards after the previous instruction's moves and their queued follow-ups. [Balance effect](src/engine/abilities/parts/effect/AbilityPart_Effect_EqualizeCards.ts)

## Engine and frontend systems

| System | Responsibility |
| --- | --- |
| **Cards, objects, and zones** | `Card` holds a card's definition and owner across zone changes. `CardObject` is its current rules object, with `Spell` and `Permanent` as specialized forms. A zone change creates a new object under rule 400.7. Targets and attachments track the rules object. [Game objects](src/engine/GameObject.ts) · [Zones](src/engine/Zone.ts) |
| **Turns and priority** | `Game` owns the players, turn, current step, and priority. `Step` runs turn-based actions before granting priority. The turn player gets priority after declarations and after each resolution. See rule 117. [Game](src/engine/Game.ts) · [Steps](src/engine/Step.ts) |
| **Stack and choices** | The stack holds spells and separate occurrences of activated or triggered abilities. Consecutive passes resolve one stack object or end the step if the stack is empty. The stack rechecks spell targets at resolution. Choices pause processing until the acting player submits valid input. [Stack](src/engine/Stack.ts) · [Choices](src/engine/Game.ts) |
| **Mana** | `ManaUtility` parses mana costs and handles payment. `PlayerActionManager` checks available mana and can activate eligible mana abilities to pay for a spell. Mana pools empty at step boundaries. [Mana](src/engine/mana.ts) · [Actions and autopay](src/engine/actions/PlayerActionManager.ts) |
| **Combat** | `CombatManager` validates and tracks attackers, blockers, and bands. It gathers damage assignments, retains their sources for checks such as protection, and deals damage among combatants in one batch. [Combat manager](src/engine/CombatManager.ts) |
| **Browser UI** | `UIRoot` reacts to engine events and coordinates card views, targeting, and choice dialogs. `UICombat` renders declarations and gathers damage assignments. `UIEventManager` carries frontend interactions such as card clicks. [UI root](src/ui/UIRoot.ts) · [Combat UI](src/ui/UICombat.ts) · [UI events](src/ui/UIEventManager.ts) |
| **Card data and artwork** | The local JSON catalogs supply mechanics, Oracle text, illustrator credits, and Scryfall art crops. The shared [card face renderer](src/ui/cardFace.ts) layers the art, modern frame, and current characteristics for the battlefield, previews, and piles. The Scryfall service provides card and set metadata lookups. [Card catalog](src/index.ts) · [Card view](src/ui/UICard.ts) · [Scryfall service](src/scryfallService.ts) |
| **Build and tests** | Vite runs the browser app and production build. Vitest covers general engine behavior and individual cards. `npm run check` runs TypeScript, ESLint, and the test suite. [Engine tests](src/engine/tests) · [Package scripts](package.json) |

## Headless players

After `Game.init()`, add the players and call `game.startGame()`. A match driver reads `game.currentDecision()` to find the chooser. Give each controller its seat number, `game.observe(seat)`, and `game.currentDecision(seat)`. Both payloads are detached data and can be sent as JSON. The scoped decision is null when another seat is choosing or the game has ended. The observation includes current looking permissions. A controller can remember previously revealed information in its own history.

Submit with `game.submitDecision(seat, decision.id, answer)`. A successful answer returns true. Rejected answers preserve the pending decision. Use `game.canSubmitDecision(seat, decision.id, answer)` to check a proposed combination without acting. Indices refer to the options in that specific decision. IDs identify game objects across decisions for their lifetime in a zone. Player IDs and object IDs occupy separate namespaces.

| Decision | Answer |
|---|---|
| Actions or named options | Zero-based option index. Passing and confirming combat are explicit options. |
| Targets or card selection | Ordered array of option indices. An empty array acknowledges a look or selects zero cards when permitted. |
| Number | Integer within the displayed bounds that passes the decision validator. |
| Mana spend | Six amounts in white, blue, black, red, green, colorless order. |
| Combat damage or damage prevention/redirection | One amount per recipient or hit, in displayed order. |
| Attacking bands | During an action decision with band candidates, `{ bands: [[objectId, ...], ...] }` replaces the proposed grouping. |
| Cancel | JSON `null` when the decision is cancellable. |

The OpenAI adapter prepares a fixed-choice question and a seat-filtered JSON input. Call `prepareOpenAIDecision(game, seat, decision.id)`, send its `request` to the local `POST /api/decisions` relay, then pass the result to `submitResponse`. A single candidate can be applied locally with `submitOnlyChoice()`. The adapter generates bounded candidate sets for card selections, targets, and allocations. Callers can also supply a shortlist of `{ label, answer }` candidates in the fourth argument’s `candidates` field. The adapter checks legality before offering them and the engine rechecks the returned answer against its decision ID. [OpenAI adapter](src/ai/openaiDecisions.ts) · [Decisions API](https://developers.openai.com/api/docs/guides/decisions)

The model receives one seat-filtered snapshot with visible zones and full battlefield state under `observation.you` and `observation.opponents`. The question carries the choice instructions and legal menu. The engine retains the original decision to validate the answer.

At turn start, matches with a live bot send one public board snapshot to the Decisions API for ratings of each remaining player and every permanent except basic lands. Gameplay and table-chat prompts attach each 0–100 rating to its player or permanent. On local and online boards, **Threat and salt scores (testing)** shows player threat in the life display and card scores on the cards. The catalogs store EDHREC salt on its original 0–4 scale using MTGJSON's 2 December 2026 set exports. `null` marks an unavailable rating. Among model prompts, EDHREC salt is available to the turn-start assessment. [Turn assessment](src/ai/turnThreatAssessment.ts) · [MTGJSON field](https://mtgjson.com/data-models/card/card-set/#edhrecsaltiness)

### Subgames

When an ability starts a subgame, the parent exposes `game.pendingSubgame` and calls the match driver's `onSubgame` hook. In a fresh engine runtime, add the supplied players with their decks, map controllers using `parentSeat`, and call `startSubgame(child, request, options)`. The child reports its winning seat or a draw. The parent restores its libraries before resuming the ability. The browser uses a separate board for each nested game. [Subgames](src/engine/subgame.ts)

Shahrazad uses `AbilityPart_PlaySubgame` to start the child game and signal the next part for each player who did not win. Its resolving parts then calculate and apply the life loss. [Subgame ability part](src/engine/abilities/parts/AbilityPart_PlaySubgame.ts) · [Shahrazad configuration](cards_arn.json#L223)

## Shared online table

The online server coordinates anonymous browser sessions, seat reservations, and the draft. It runs each Magic game in a worker with its own engine instance. A Shahrazad subgame gets a separate worker and a seat map back to the parent. The parent remains suspended until the worker reports the result.

The browser joins the table by HTTP and consumes a server-sent event stream. Each snapshot contains the observation for that viewer, plus that seat’s pending decision when applicable. Commands carry the match ID and, for gameplay, the context and decision IDs. The server derives the seat from the session cookie and validates commands through the engine. A spectator receives the public observation. Draft pools and unopened packs stay in the draft coordinator, which sends each seat its own view.

Offline and online matches use the same Pixi board, card views, and choice panels. The offline board reads its local engine. The online board projects the viewer’s snapshot onto the same renderer and sends input back to the server. Public game records provide animation cues such as attacks, damage, and reveals. Hand and library counts render without creating visible card identities for hidden cards.

The server makes model requests on behalf of bots and enforces a shared hourly budget. The browser-facing online routes accept table commands. A failed bot decision remains pending and can be retried by the host.
