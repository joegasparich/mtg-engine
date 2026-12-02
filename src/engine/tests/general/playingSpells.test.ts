import { GameRecordType } from "@engine/events/GameRecord";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { makeAbility } from "@engine/abilities";
import { TargetCount } from "@engine/abilities/parts/AbilityPart_Target";
import { PlayerActions } from "@engine/actions";
import playerActionManager,{ TargetType,TargetTypeKeys } from "@engine/actions/PlayerActionManager";
import { GameEvent_CastSpell,GameEvent_GoToNextTurn,GameEvent_GoToStep,GameEvent_PlayLand,GameEvent_SacrificePermanent } from "@engine/events";
import gameEventManager,{ type EventCheck,GameEvent_Log,GameEventType } from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import { type Spell,StackAbility } from "@engine/GameObject";
import { ManaColour } from "@engine/mana";
import Player from "@engine/Player";
import { StepIndex } from "@engine/Step";
import { addTestCard,FOREST,GRIZZLY_BEARS,moveTestCard,passPriorityRound,startMainPhase,startTestGame,stockLibrary } from "@engine/tests/testData";
import { type CardDef,CardType } from "~/defs";
import { cardData } from "~/index";

let player: Player;

beforeEach(async () => {
    Game.init();
    game.players.length = 0;
    player = game.addPlayer([]);
});

function addForestToHand(owner: Player) {
    const forest = addTestCard(cardData[FOREST], owner, owner.hand);
    return forest;
}

test("a variable target count can be cancelled and locks the number of distinct targets for this cast", () => {
    const other = game.addPlayer([]);
    startMainPhase();
    const spell = addTestCard({
        ...cardData[GRIZZLY_BEARS], types: [CardType.Instant], cost: "{G}",
        abilities: [{ parts: { AbilityPart_Target: { targets: [{ count: TargetCount.Any, validTargets: [TargetTypeKeys.Player], saveAs: "PLAYERS" }] } } }],
    }, player, player.hand);
    const forest = addTestCard(cardData[FOREST], player, player.battlefield);
    const action = new PlayerActions.PlayCard(spell);
    action.perform(player);
    const first = game.pendingTargetCountChoice;
    expect(first.max).toBe(2);
    first.submit(other, 1);
    for (const invalid of [-1, 0.5, 3, NaN]) first.submit(player, invalid);
    expect(game.pendingTargetCountChoice).toBe(first);
    first.submit(player, null);
    expect(game.hasPendingPlayerInput).toBe(false);
    expect(forest.tapped).toBe(false);
    expect(spell.zone).toBe(player.hand);

    action.perform(player);
    first.submit(player, 0);
    game.pendingTargetCountChoice.submit(player, 2);
    const targets = game.pendingTargeter;
    expect(targets.count).toBe(2);
    targets.onTargeted([player]);
    targets.onTargeted([player, player]);
    expect(game.pendingTargeter).toBe(targets);
    expect(forest.tapped).toBe(false);
    targets.onTargeted([player, other]);
    expect(forest.tapped).toBe(true);
    expect(game.stack.objects[0].targets).toEqual([player, other]);
});

test("a variable count is announced before targets are chosen and each group retains its own targets", () => {
    const opponent = game.addPlayer([]);
    startMainPhase();
    const creature = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
    addTestCard(cardData[FOREST], player, player.battlefield);
    const card = addTestCard({
        ...cardData[GRIZZLY_BEARS], types: [CardType.Instant], cost: "{G}",
        abilities: [{ parts: { AbilityPart_Target: { targets: [
            { validTargets: [TargetTypeKeys.Permanent], predicate: { cardType: CardType.Creature }, saveAs: "CREATURE" },
            { count: TargetCount.Any, validTargets: [TargetTypeKeys.Player], saveAs: "PLAYERS" },
        ] } } }],
    }, player, player.hand);

    new PlayerActions.PlayCard(card).perform(player);
    game.pendingTargetCountChoice.submit(player, 2);
    expect(game.pendingTargeter.validateTargets([opponent])).toBe(false);
    game.pendingTargeter.onTargeted([creature]);
    game.pendingTargeter.onTargeted([player, opponent]);
    const spell = game.stack.objects[0] as Spell;
    expect(spell.targets).toEqual([creature, player, opponent]);

    moveTestCard(creature, opponent.graveyard);
    passPriorityRound();
    expect(spell.abilities[0].slate).toMatchObject({ PLAYERS: [player, opponent], CREATURE: [] });
});

test("shows each mode, rejects unavailable choices, and can cancel before choosing targets", () => {
    const other = game.addPlayer([]);
    startMainPhase();
    const targetCreature = { rulesText: "Choose a creature", parts: { AbilityPart_Target: {
        targets: [{
            saveAs: "CREATURE", validTargets: [TargetTypeKeys.Permanent],
            predicate: { cardType: CardType.Creature },
        }]
    } } };
    const targetPlayer = { rulesText: "Choose a player", parts: { AbilityPart_Target: { targets: [{ saveAs: "PLAYER", validTargets: [TargetTypeKeys.Player] }] } } };
    const def: CardDef = {
        ...cardData[GRIZZLY_BEARS], types: [CardType.Instant], cost: "{G}", abilities: [],
        spellModes: [{ abilities: [targetCreature] },
            { abilities: [targetPlayer] }],
    };
    const card = addTestCard(def, player, player.hand);
    const forest = addTestCard(cardData[FOREST], player, player.battlefield);
    const action = new PlayerActions.PlayCard(card);
    action.perform(player);

    const first = game.pendingModeChoice;
    expect(first.options).toEqual([{ text: "Choose a creature", enabled: false }, { text: "Choose a player", enabled: true }]);
    first.submit(other, 1);
    for (const invalid of [0, -1, 2, NaN, 0.5])
        first.submit(player, invalid);
    expect(game.pendingModeChoice).toBe(first);
    expect(game.pendingTargeter).toBeNull();
    first.submit(player, null);
    expect(game.pendingModeChoice).toBeNull();
    expect(game.priorityPlayer).toBe(player);

    action.perform(player);
    const second = game.pendingModeChoice;
    first.submit(player, 1);
    expect(game.pendingModeChoice).toBe(second);
    second.submit(player, 1);
    expect(game.pendingTargeter.validateTargets([other])).toBe(true);
    game.pendingTargeter.onCancelled();

    expect(card.zone).toBe(player.hand);
    expect(forest.tapped).toBe(false);
    expect(game.stack.objects).toEqual([]);
    expect(playerActionManager.getCardActions(card, player)).toHaveLength(1);
});

test("announces the mode before X and preserves each spell's mode until it resolves", () => {
    const other = game.addPlayer([]);
    startMainPhase();
    const def: CardDef = {
        ...cardData[GRIZZLY_BEARS], types: [CardType.Instant], cost: "{X}{G}", abilities: [],
        spellModes: [
            { abilities: [{ rulesText: "Gain life", parts: {
                AbilityPart_Effect_GainLife: { inSignal: "SPELL_RESOLVE", target: "THIS.controller", amount: 1 },
            } }] },
            { abilities: [{ rulesText: "Target player gains life", parts: {
                AbilityPart_Target: { targets: [{ saveAs: "PLAYER", validTargets: [TargetTypeKeys.Player] }] },
                AbilityPart_Effect_GainLife: { inSignal: "SPELL_RESOLVE", target: "PLAYER", amount: 2 },
            } }] },
        ],
    };
    const first = addTestCard(def, player, player.hand);
    const second = addTestCard(def, player, player.hand);
    player.manaPool[ManaColour.G] = 3;
    expect(game.stack.spellCast(player, first)).toBe(false);
    expect(game.stack.spellCast(player, first, [other], 0, 0)).toBe(false);
    expect(game.stack.spellCast(player, first, [], 0, 1)).toBe(false);
    expect(game.stack.spellCast(player, first, [], 0, 2)).toBe(false);

    new PlayerActions.PlayCard(first).perform(player);
    expect(game.pendingXChoice).toBeNull();
    game.pendingModeChoice.submit(player, 1);
    expect(game.pendingTargeter).toBeNull();
    game.pendingXChoice.submit(player, 1);
    game.pendingTargeter.onTargeted([other]);

    new PlayerActions.PlayCard(second).perform(player);
    game.pendingModeChoice.submit(player, 0);
    game.pendingXChoice.submit(player, 0);
    expect(game.pendingTargeter).toBeNull();
    expect(game.stack.objects).toMatchObject([
        { card: first.card, chosenMode: 1, chosenX: 1, targets: [other] },
        { card: second.card, chosenMode: 0, chosenX: 0, targets: [] },
    ]);

    passPriorityRound();
    expect([player.life, other.life]).toEqual([21, 20]);
    passPriorityRound();
    expect([player.life, other.life]).toEqual([21, 22]);
});

test("announces a safe affordable X, with cancellation before mana is paid", () => {
    const other = game.addPlayer([]);
    startMainPhase();
    const spell = addTestCard({
        ...cardData[GRIZZLY_BEARS], types: [CardType.Instant], cost: "{X}{X}{1}{U}", abilities: [],
    }, player, player.hand);
    player.manaPool[ManaColour.R] = 5;
    const action = new PlayerActions.PlayCard(spell);
    action.perform(player);
    expect(game.pendingXChoice).toBeNull();
    expect(playerActionManager.getCardActions(spell, player)).toEqual([]);

    player.manaPool[ManaColour.U] = 1;
    action.perform(player);
    const first = game.pendingXChoice;
    expect(first.max).toBe(2);
    first.submit(other, 2);
    for (const invalid of [-1, 1.5, 3, Infinity, NaN])
        first.submit(player, invalid);
    expect(game.pendingXChoice).toBe(first);

    first.submit(player, null);
    expect(spell.zone).toBe(player.hand);
    expect(game.priorityPlayer).toBe(player);
    expect(game.stack.objects).toEqual([]);
    expect(player.manaPool[ManaColour.U]).toBe(1);
    expect(player.manaPool[ManaColour.R]).toBe(5);

    action.perform(player);
    const second = game.pendingXChoice;
    first.submit(player, 2);
    expect(game.pendingXChoice).toBe(second);
    player.manaPool[ManaColour.R] = 4;
    second.submit(player, 2);
    expect(game.pendingXChoice).toBe(second);
    second.submit(player, 1);
    expect(game.stack.objects.at(-1)).toMatchObject({ card: spell.card, chosenX: 1, cost: [0, 1, 0, 0, 0, 0, 3] });
    expect(player.manaPool[ManaColour.R]).toBe(1);
    expect(player.manaPool[ManaColour.U]).toBe(0);
});

test("a spending restriction applies to every X without changing the spell's mana cost on the stack", () => {
    game.addPlayer([]);
    startMainPhase();
    const spell = addTestCard({
        ...cardData[GRIZZLY_BEARS], types: [CardType.Sorcery], cost: "{X}{X}{1}{U}",
        xPaymentColour: "G", abilities: [],
    }, player, player.hand);
    player.manaPool[ManaColour.U] = 1;
    player.manaPool[ManaColour.G] = 4;
    const action = new PlayerActions.PlayCard(spell);
    action.perform(player);
    expect(game.pendingXChoice.max).toBe(1);
    game.pendingXChoice.submit(player, null);

    player.manaPool[ManaColour.R] = 6;
    action.perform(player);
    const choice = game.pendingXChoice;
    expect(choice.max).toBe(2);
    player.manaPool[ManaColour.G] = 3;
    choice.submit(player, 2);
    expect(game.pendingXChoice).toBe(choice);
    const forest = addTestCard(cardData[FOREST], player, player.battlefield);
    choice.submit(player, 2);
    expect(forest.tapped).toBe(true);
    expect(player.manaPool).toEqual([0, 0, 0, 5, 0, 0]);
    expect(game.stack.objects.at(-1)).toMatchObject({ chosenX: 2, cost: [0, 1, 0, 0, 0, 0, 5] });
});

test("manaValueEquals accepts a number or a numeric slate reference", () => {
    const bears = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);
    const forest = addForestToHand(player);
    const ability = makeAbility({ parts: {
        AbilityPart_Target: { targets: [{ predicate: { manaValueEquals: "AMOUNT" } }] },
    } }, bears);
    expect(matchesCardPredicate(forest, { manaValueEquals: 0 })).toBe(true);
    expect(matchesCardPredicate(bears, { manaValueEquals: 0 })).toBe(false);
    const filter = ability.targeter.targets[0].predicate;
    expect(matchesCardPredicate(bears, filter)).toBe(false);
    ability.slate.AMOUNT = [2];
    expect(matchesCardPredicate(bears, filter)).toBe(true);
    ability.slate.AMOUNT = [0];
    expect(matchesCardPredicate(bears, filter)).toBe(false);
    expect(matchesCardPredicate(forest, filter)).toBe(true);
});

test("an X-dependent alternative must be affordable and match X before casting and on resolution", () => {
    startMainPhase();
    const source = addTestCard({
        ...cardData[GRIZZLY_BEARS], types: [CardType.Instant], cost: "{X}{U}",
        abilities: [{ parts: {
            AbilityPart_Target: { targets: [{ saveAs: "SPELL", validTargets: [TargetTypeKeys.Spell],
                predicate: { anyOf: [{ manaValueEquals: "THIS.chosenX" }, { cardType: CardType.Artifact }] } }] },
            AbilityPart_Effect_GainLife: { inSignal: "SPELL_RESOLVE", target: "THIS.controller", amount: 1 },
        } }],
    }, player, player.hand);
    const bears = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);
    expect(game.stack.spellCast(player, bears)).toBe(true);
    const target = game.stack.objects[0] as Spell;
    player.manaPool[ManaColour.U] = 2;
    expect(playerActionManager.getCardActions(source, player)).toHaveLength(0);
    player.manaPool[ManaColour.U] = 3;
    playerActionManager.getCardActions(source, player)[0].perform(player);
    const choice = game.pendingXChoice;
    choice.submit(player, 1);
    expect(game.pendingXChoice).toBe(choice);
    expect(game.pendingTargeter).toBeNull();
    expect(player.manaPool[ManaColour.U]).toBe(3);
    choice.submit(player, 2);
    expect(game.pendingTargeter.validateTargets([target])).toBe(true);
    game.pendingTargeter.onCancelled();
    expect(source.chosenX).toBeUndefined();
    expect(source.spellTargeter.validateTargets([target])).toBe(false);
    expect(player.manaPool[ManaColour.U]).toBe(3);

    playerActionManager.getCardActions(source, player)[0].perform(player);
    game.pendingXChoice.submit(player, 2);
    game.pendingTargeter.onTargeted([target]);

    target.cost = [0, 0, 0, 0, 1, 0, 0];
    passPriorityRound();
    expect(player.life).toBe(20);
    expect(game.stack.objects).toEqual([target]);
    expect(player.graveyard.objects.map(object => object.card)).toEqual([source.card]);
});

test("multiple targets can use different alternatives but must share one affordable X", () => {
    const bears = cardData[GRIZZLY_BEARS];
    const source = addTestCard({ ...bears, cost: "{X}", abilities: [{ parts: {
        AbilityPart_Target: { targets: [{ validTargets: [TargetTypeKeys.Permanent], count: 2,
            predicate: { anyOf: [{ cardType: CardType.Artifact }, { manaValueEquals: "THIS.chosenX" }] } }] },
    } }] }, player, player.hand);
    addTestCard(bears, player, player.battlefield);
    const blocker = addTestCard({ ...bears, cost: "{3}" }, player, player.battlefield);
    player.manaPool[ManaColour.G] = 3;
    expect(source.spellTargeter.hasLegalTargets()).toBe(false);
    blocker.types = [CardType.Artifact];
    player.manaPool[ManaColour.G] = 2;
    expect(source.spellTargeter.hasLegalTargets()).toBe(true);
    expect(source.chosenX).toBeUndefined();
});

test("noneOf can require an affordable X different from every candidate's mana value", () => {
    const source = addTestCard({ ...cardData[GRIZZLY_BEARS], cost: "{X}", abilities: [{ parts: {
        AbilityPart_Target: { targets: [{ zone: "battlefield", predicate: { noneOf: [{ manaValueEquals: "THIS.chosenX" }] } }] },
    } }] }, player, player.hand);
    addTestCard(cardData[FOREST], player, player.battlefield).tapped = true;
    expect(source.spellTargeter.hasLegalTargets()).toBe(false);
    player.manaPool[ManaColour.G] = 1;
    expect(source.spellTargeter.hasLegalTargets()).toBe(true);
});

test("cancelling targets after announcing X leaves the spell and mana available", () => {
    const other = game.addPlayer([]);
    startMainPhase();
    const spell = addTestCard({
        ...cardData[GRIZZLY_BEARS], types: [CardType.Instant], cost: "{X}{G}",
        abilities: [{ parts: { AbilityPart_Target: { targets: [{ saveAs: "PLAYER", validTargets: [TargetTypeKeys.Player] }] } } }],
    }, player, player.hand);
    const forest = addTestCard(cardData[FOREST], player, player.battlefield);
    player.manaPool[ManaColour.R] = 1;
    new PlayerActions.PlayCard(spell).perform(player);
    game.pendingXChoice.submit(player, 1);
    expect(game.pendingTargeter.validateTargets([other])).toBe(true);
    game.pendingTargeter.onCancelled();
    expect(spell.zone).toBe(player.hand);
    expect(player.manaPool[ManaColour.R]).toBe(1);
    expect(forest.tapped).toBe(false);
    expect(game.priorityPlayer).toBe(player);
});

test("anyOf alternatives must also satisfy the shared fields, and player eligibility is explicit", () => {
    const creature = cardData[GRIZZLY_BEARS];
    const target = addTestCard(creature, player, player.battlefield);
    const spell = addTestCard({
        ...creature, types: [CardType.Instant], abilities: [{ parts: {
            AbilityPart_Target: {
                targets: [{
                    saveAs: "TARGET", validTargets: [TargetTypeKeys.Player, TargetTypeKeys.Permanent],
                    predicate: { anyOf: [{ cardType: CardType.Creature }, { cardType: CardType.Artifact }], tapped: true },
                }]
            },
        } }],
    }, player, player.hand);
    const { spellTargeter } = spell;

    expect(spellTargeter.validateTargets([player])).toBe(true);
    expect(spellTargeter.validateTargets([target])).toBe(false);
    target.tapped = true;
    expect(spellTargeter.validateTargets([target])).toBe(true);
    target.types = [CardType.Artifact];
    expect(spellTargeter.validateTargets([target])).toBe(true);
    target.types = [CardType.Enchantment];
    expect(spellTargeter.validateTargets([target])).toBe(false);
});

test.each([
    { key: TargetTypeKeys.Permanent, mask: TargetType.Permanent },
    { key: TargetTypeKeys.Spell, mask: TargetType.Spell },
])("a $key target request only accepts that kind of object", ({ key, mask }) => {
    const other = game.addPlayer([]);
    startMainPhase();
    const creature = cardData[GRIZZLY_BEARS];
    const source = addTestCard({
        ...creature, types: [CardType.Instant], cost: "{G}", abilities: [{ parts: {
            AbilityPart_Target: { targets: [{ saveAs: "TARGET", validTargets: [key] }] },
        } }],
    }, player, player.hand);
    const inHand = addTestCard(creature, other, other.hand);
    const toCast = addTestCard(creature, other, other.hand);
    expect(source.spellTargeter.hasLegalTargets()).toBe(false);

    const permanent = addTestCard(creature, other, other.battlefield);
    const stackAbility = new StackAbility(other, permanent, makeAbility({ parts: {} }, permanent), "unused");
    game.stack.onEnter(stackAbility);
    expect(source.spellTargeter.hasLegalTargets()).toBe(key === TargetTypeKeys.Permanent);
    expect(game.stack.spellCast(other, toCast)).toBe(true);
    const spell = game.stack.objects.at(-1);

    player.manaPool[ManaColour.G] = 1;
    new PlayerActions.PlayCard(source).perform(player);
    const request = game.pendingTargeter;
    const target = key === TargetTypeKeys.Permanent ? permanent : spell;
    expect(request.targetType).toBe(mask);
    expect(request.validateTargets([permanent])).toBe(key === TargetTypeKeys.Permanent);
    expect(request.validateTargets([spell])).toBe(key === TargetTypeKeys.Spell);
    expect(request.validateTargets([stackAbility])).toBe(false);
    expect(request.validateTargets([inHand])).toBe(false);
    request.onTargeted([target]);
    expect(game.stack.objects.at(-1)).toMatchObject({ card: source.card, targets: [target] });
});

test.each([StepIndex.Main, StepIndex.SecondMain])("plays the first land directly onto the battlefield in main phase step %s", step => {
    startTestGame();
    const forest = addForestToHand(player);
    gameEventManager.addEvent(new GameEvent_GoToStep(step));

    const [action] = playerActionManager.getCardActions(forest, player);
    const onPlay = vi.fn();
    const onMove = vi.fn();
    const stopObservingPlays = gameEventManager.records.on(GameRecordType.LandPlayed, onPlay);
    const stopObservingMoves = gameEventManager.records.on(GameRecordType.ZoneChanged, onMove);
    try {
        action.perform(player);
    } finally {
        stopObservingPlays();
        stopObservingMoves();
    }

    expect(onPlay).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ player, land: expect.objectContaining({ card: forest.card }) }));
    expect(onMove).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        oldObject: forest,
        newObject: expect.objectContaining({ card: forest.card }),
        oldZone: player.hand,
        newZone: player.battlefield,
    }));
    expect(player.hand.objects).toHaveLength(0);
    expect(player.battlefield.objects.map(object => object.card)).toEqual([forest.card]);
});

test("the casting event and stack reject lands", () => {
    startTestGame();
    const forest = addForestToHand(player);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Main));

    gameEventManager.addEvent(new GameEvent_CastSpell(player, forest));
    expect(game.stack.spellCast(player, forest)).toBe(false);

    expect(forest.zone).toBe(player.hand);
    expect(game.stack.objects).toHaveLength(0);
    expect(playerActionManager.getCardActions(forest, player)).toHaveLength(1);
});

test("a land play requires an empty stack even if the action was already offered", () => {
    startTestGame();
    const forest = addForestToHand(player);
    const bears = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Main));
    const [play] = playerActionManager.getCardActions(forest, player);

    game.stack.spellCast(player, bears);
    expect(playerActionManager.getCardActions(forest, player)).toHaveLength(0);
    play.perform(player);
    expect(forest.zone).toBe(player.hand);
    expect(game.stack.objects).toContainEqual(expect.objectContaining({ card: bears.card }));

    game.stack.resolveAll();
    play.perform(player);
    expect(player.battlefield.objects.map(object => object.card)).toContain(forest.card);
});

test("both main phases share one land play, including previously offered actions", () => {
    startTestGame();
    const firstLand = addForestToHand(player);
    const secondLand = addForestToHand(player);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Main));
    const [firstPlay] = playerActionManager.getCardActions(firstLand, player);
    const [secondPlay] = playerActionManager.getCardActions(secondLand, player);

    firstPlay.perform(player);
    expect(playerActionManager.getCardActions(secondLand, player)).toHaveLength(0);
    secondPlay.perform(player);
    expect(secondLand.zone).toBe(player.hand);

    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.SecondMain));
    expect(playerActionManager.getCardActions(secondLand, player)).toHaveLength(0);
    gameEventManager.addEvent(new GameEvent_PlayLand(player, secondLand));

    expect(player.battlefield.objects.map(object => object.card)).toEqual([firstLand.card]);
    expect(player.hand.objects).toEqual([secondLand]);
});

test("finite additional land permissions stack and queued plays recheck the remaining allowance", () => {
    startMainPhase();
    const extraLand = { ...cardData[GRIZZLY_BEARS], abilities: [{ parts: {
        AbilityPart_AllowAdditionalLandPlays: { continuous: true, amount: 1 },
    } }] };
    addTestCard(extraLand, player, player.battlefield);
    addTestCard(extraLand, player, player.battlefield);
    const lands = Array.from({ length: 4 }, () => addForestToHand(player));
    gameEventManager.addEvents(lands.map(land => new GameEvent_PlayLand(player, land)));
    expect(gameEventManager.records.thisTurn(GameRecordType.LandPlayed).map(record => record.land.card))
        .toEqual(lands.slice(0, 3).map(land => land.card));
    expect(lands[3].zone).toBe(player.hand);
});

test("a rejected land play is skipped while the next event is recorded", () => {
    startTestGame();
    const forest = addForestToHand(player);
    const rejected = new GameEvent_PlayLand(player, forest);
    const completed = new GameEvent_Log(GameEventType.Log, "After the rejected land play");
    const onPlay = vi.fn();
    const onPerformed = vi.fn();
    const onRejectedCompletion = vi.fn();
    const onCompleted = vi.fn();
    const log = vi.mocked(console.log);
    const logStart = log.mock.calls.length;
    rejected.then(onRejectedCompletion);
    completed.then(onCompleted);

    const stopObservingPlays = gameEventManager.records.on(GameRecordType.LandPlayed, onPlay);
    gameEventManager.onPerformed(GameEventType.All, onPerformed);
    try {
        gameEventManager.addEvents([rejected, completed]);
    } finally {
        stopObservingPlays();
        gameEventManager.offPerformed(GameEventType.All, onPerformed);
    }

    expect(forest.zone).toBe(player.hand);
    expect(onPlay).not.toHaveBeenCalled();
    expect(onRejectedCompletion).not.toHaveBeenCalled();
    expect(onPerformed).toHaveBeenCalledExactlyOnceWith(completed);
    expect(onCompleted).toHaveBeenCalledTimes(1);
    expect(log.mock.calls.slice(logStart)).toEqual([[`%cGameEvent: ${completed.label}`, "color: cyan;"]]);
});

test("a new turn restores the land play for the active player only", () => {
    const opponent = game.addPlayer([]);
    startTestGame();
    stockLibrary(player);
    stockLibrary(opponent);
    const firstLand = addForestToHand(player);
    const secondLand = addForestToHand(player);
    const opponentLand = addForestToHand(opponent);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Main));
    const [previousTurnPlay] = playerActionManager.getCardActions(secondLand, player);
    new PlayerActions.PlayCard(firstLand).perform(player);

    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Main));
    previousTurnPlay.perform(opponent);
    expect(secondLand.zone).toBe(player.hand);
    expect(opponent.battlefield.objects).toHaveLength(0);

    const [opponentPlay] = playerActionManager.getCardActions(opponentLand, opponent);
    opponentPlay.perform(opponent);
    expect(opponent.battlefield.objects.map(object => object.card)).toEqual([opponentLand.card]);

    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Main));
    const [nextTurnPlay] = playerActionManager.getCardActions(secondLand, player);
    nextTurnPlay.perform(player);
    expect(player.battlefield.objects.map(object => object.card)).toEqual([firstLand.card, secondLand.card]);
});

test("a spell action from the previous turn cannot spend either player's mana", () => {
    const opponent = game.addPlayer([]);
    startMainPhase();
    const bears = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);
    player.manaPool[ManaColour.G] = 2;
    const [action] = playerActionManager.getCardActions(bears, player);

    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Main));
    opponent.manaPool[ManaColour.G] = 2;
    player.manaPool[ManaColour.G] = 2;
    action.perform(opponent);
    action.perform(player);

    expect(bears.zone).toBe(player.hand);
    expect(opponent.manaPool[ManaColour.G]).toBe(2);
    expect(player.manaPool[ManaColour.G]).toBe(2);
});

test("should cast creature spell from hand (bypassing cost)", () => {
    startMainPhase();
    const bears = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);

    const cardEnteredStack = vi.spyOn(game.stack, "resolveSpell");
    gameEventManager.addEvent(new GameEvent_CastSpell(player, bears));

    passPriorityRound();
    expect(cardEnteredStack).toHaveBeenCalledTimes(1);

    // Check card entered battlefield
    expect(player.battlefield.objects.length).toBe(1);
    expect(player.battlefield.objects[0].card).toBe(bears.card);
});

test("shouldn't play creature card from hand with insufficient mana", () => {
    startMainPhase();
    const bears = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);

    expect(player.hand.objects.length).toBe(1);
    expect(player.hand.objects[0].def).toBe(cardData[GRIZZLY_BEARS]);

    const cardEnteredStack = vi.spyOn(game.stack, "resolveSpell");

    (new PlayerActions.PlayCard(bears)).perform(player);

    // Check stack never resolved
    expect(cardEnteredStack).toHaveBeenCalledTimes(0);

    // Check card remained in hand
    expect(player.hand.objects.length).toBe(1);
    expect(player.hand.objects[0].def).toBe(cardData[GRIZZLY_BEARS]);

    // Check card did not enter battlefield
    expect(player.battlefield.objects.length).toBe(0);
});

test("should play creature card from hand with sufficient mana", () => {
    startMainPhase();
    const bears = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);

    expect(player.hand.objects.length).toBe(1);
    expect(player.hand.objects[0].def).toBe(cardData[GRIZZLY_BEARS]);

    // Add two green mana
    player.manaPool[ManaColour.G] = 2;

    const cardEnteredStack = vi.spyOn(game.stack, "resolveSpell");

    (new PlayerActions.PlayCard(bears)).perform(player);

    passPriorityRound();
    expect(cardEnteredStack).toHaveBeenCalledTimes(1);

    // Check mana paid properly
    expect(player.manaPool[ManaColour.G]).toBe(0);

    // Check card left hand
    expect(player.hand.objects.length).toBe(0);

    // Check card entered battlefield
    expect(player.battlefield.objects.length).toBe(1);
    expect(player.battlefield.objects[0].def).toBe(cardData[GRIZZLY_BEARS]);
});

test("should play creature card from hand with excess mana", () => {
    startMainPhase();
    const bears = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);

    expect(player.hand.objects.length).toBe(1);
    expect(player.hand.objects[0].def).toBe(cardData[GRIZZLY_BEARS]);

    // Add two green mana
    player.manaPool[ManaColour.G] = 3;

    const cardEnteredStack = vi.spyOn(game.stack, "resolveSpell");

    (new PlayerActions.PlayCard(bears)).perform(player);

    passPriorityRound();
    expect(cardEnteredStack).toHaveBeenCalledTimes(1);

    // Check mana paid properly
    expect(player.manaPool[ManaColour.G]).toBe(1);

    // Check card left hand
    expect(player.hand.objects.length).toBe(0);

    // Check card entered battlefield
    expect(player.battlefield.objects.length).toBe(1);
    expect(player.battlefield.objects[0].def).toBe(cardData[GRIZZLY_BEARS]);
});

test("should play creature card from hand with generic mana", () => {
    startMainPhase();
    const bears = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);

    expect(player.hand.objects.length).toBe(1);
    expect(player.hand.objects[0].def).toBe(cardData[GRIZZLY_BEARS]);

    // Add two green mana
    player.manaPool[ManaColour.G] = 1;
    player.manaPool[ManaColour.Colourless] = 1;

    const cardEnteredStack = vi.spyOn(game.stack, "resolveSpell");

    (new PlayerActions.PlayCard(bears)).perform(player);

    passPriorityRound();
    expect(cardEnteredStack).toHaveBeenCalledTimes(1);

    // Test mana paid properly
    expect(player.manaPool[ManaColour.G]).toBe(0);
    expect(player.manaPool[ManaColour.Colourless]).toBe(0);

    expect(player.battlefield.objects.length).toBe(1);
    expect(player.battlefield.objects[0].def).toBe(cardData[GRIZZLY_BEARS]);
});

test("an additional sacrifice cost requires an eligible permanent and can be cancelled before any payment", () => {
    const opponent = game.addPlayer([]);
    startMainPhase();
    const spell = addTestCard(cardData.find(def => def.name === "Sacrifice"), player, player.hand);
    const swamp = addTestCard(cardData.find(def => def.name === "Swamp"), player, player.battlefield);
    const bears = cardData[GRIZZLY_BEARS];
    const theirs = addTestCard(bears, opponent, opponent.battlefield);
    expect(playerActionManager.getCardActions(spell, player)).toEqual([]);
    expect(game.stack.spellCast(player, spell)).toBe(false);
    const ours = addTestCard(bears, player, player.battlefield);
    const action = new PlayerActions.PlayCard(spell);
    action.perform(player);
    const first = game.pendingResolutionChoice;
    expect(first.options).toEqual([ours]);
    first.submit(opponent, [ours]);
    first.submit(player, [theirs]);
    first.submit(player, [swamp]);
    expect(game.pendingResolutionChoice).toBe(first);
    first.cancel(player);
    expect(game.pendingResolutionChoice).toBeNull();
    expect(spell.zone).toBe(player.hand);
    expect(swamp.tapped).toBe(false);
    expect(ours.retired).toBe(false);

    action.perform(player);
    const second = game.pendingResolutionChoice;
    first.submit(player, [ours]);
    const forbidSacrifice = (check: EventCheck) => check.removeWhere(event => event instanceof GameEvent_SacrificePermanent);
    gameEventManager.onCheck(forbidSacrifice);
    try {
        second.submit(player, [ours]);
        expect(game.pendingResolutionChoice).toBe(second);
        second.cancel(player);
        expect(playerActionManager.getCardActions(spell, player)).toEqual([]);
        expect(game.stack.spellCast(player, spell, [], 0, undefined, { card: ours })).toBe(false);
        expect(gameEventManager.records.thisTurn(GameRecordType.SpellCast)).toHaveLength(0);
        expect(swamp.tapped).toBe(false);
        expect(ours.zone).toBe(player.battlefield);
    } finally {
        gameEventManager.offCheck(forbidSacrifice);
    }
});

test("a creature's death trigger from a casting cost goes above the spell", () => {
    game.addPlayer([]);
    startMainPhase();
    const spell = addTestCard(cardData.find(def => def.name === "Sacrifice"), player, player.hand);
    const creature = addTestCard({ ...cardData[GRIZZLY_BEARS], abilities: [{ parts: {
        AbilityPart_Trigger_Dies: {},
        AbilityPart_Effect_GainLife: { target: "CONTROLLER", amount: 1 },
    } }] }, player, player.battlefield);
    const pay = vi.fn(() => expect(game.stack.objects[0]).toMatchObject({ card: spell.card }));
    gameEventManager.records.on(GameRecordType.ZoneChanged, pay, { matches: event => event.oldObject === creature });
    const cast = vi.fn(() => {
        expect(pay).toHaveBeenCalledOnce();
        expect(player.manaPool[ManaColour.B]).toBe(0);
    });
    gameEventManager.records.on(GameRecordType.SpellCast, cast);
    player.manaPool[ManaColour.B] = 1;
    new PlayerActions.PlayCard(spell).perform(player);
    game.pendingResolutionChoice.submit(player, [creature]);
    expect(pay).toHaveBeenCalledOnce();
    expect(cast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        type: GameRecordType.SpellCast, player, spell: game.stack.objects[0],
        manaPayment: expect.objectContaining({ spent: [0, 0, 1, 0, 0, 0] }),
    }));
    expect(game.stack.objects).toMatchObject([{ card: spell.card }, { source: creature }]);
    passPriorityRound();
    expect(player.life).toBe(21);
    expect(player.manaPool[ManaColour.B]).toBe(0);
    passPriorityRound();
    expect(player.manaPool[ManaColour.B]).toBe(2);
});
