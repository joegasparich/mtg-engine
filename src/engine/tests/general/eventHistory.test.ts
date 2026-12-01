import { makeAbility } from "@engine/abilities";
import { ComparisonOperator } from "@engine/abilities/NumericComparison";
import Card,{ CardKind } from "@engine/Card";
import { change,Layer } from "@engine/effects/Layers";
import { GameEvent_ChangeCardZone,GameEvent_DealDamage,GameEvent_GoToNextTurn,GameEvent_SacrificePermanent,GameEvent_TapCard,GameRecordType } from "@engine/events";
import gameEventManager,{ type EventCheck } from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import { CardObject } from "@engine/GameObject";
import { StepIndex } from "@engine/Step";
import { addTestCard,FOREST,GRIZZLY_BEARS,moveTestCard,startMainPhase,startTestGame } from "@engine/tests/testData";
import { ZoneKind } from "@engine/Zone";
import { CardType } from "~/defs";
import { cardData } from "~/index";

const { records } = gameEventManager;
const bear = cardData[GRIZZLY_BEARS];

beforeEach(() => {
    Game.init();
    game.addPlayer([]);
    game.addPlayer([]);
});

test("a listener can query the full committed batch, and an extra turn and a new game clear history", () => {
    startMainPhase();
    const player = game.currentTurnPlayer();
    const first = addTestCard(bear, player, player.battlefield);
    const second = addTestCard(bear, player, player.battlefield);
    const ability = makeAbility({ parts: { AbilityPart_CountEvents: {
        event: { type: GameRecordType.BecomesTapped }, saveAs: "TAPS",
    } } }, first);
    const observe = vi.fn(events => {
        expect(records.batchesThisTurn.at(-1)).toBe(events);
        ability.fireSignal("default");
        expect(ability.slate.TAPS).toEqual([2]);
    });
    const stop = records.onBatch(observe);
    gameEventManager.performSimultaneous([new GameEvent_TapCard(first), new GameEvent_TapCard(first), new GameEvent_TapCard(second)]);
    stop();
    expect(observe).toHaveBeenCalledTimes(1);
    game.addExtraTurn(player);
    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    expect(game.currentTurnPlayer()).toBe(player);
    expect(records.thisTurn(GameRecordType.BecomesTapped)).toEqual([]);
    addTestCard(bear, player, player.hand);
    Game.init();
    expect(records.batchesThisTurn).toEqual([]);
});

test("turn starts snapshot the active player's permanents, including on an extra turn with no untap step", () => {
    const [player, opponent] = game.players;
    const land = addTestCard(cardData[FOREST], opponent, opponent.battlefield);
    land.controller = player;
    land.tapped = true;
    addTestCard(bear, opponent, opponent.battlefield);
    startTestGame();
    const [first] = records.thisTurn(GameRecordType.TurnStarted);
    expect(first.player).toBe(player);
    expect(first.controlledPermanents).toMatchObject([{ name: "Forest", types: [CardType.Land], tapped: true }]);
    expect(land.tapped).toBe(false);

    land.types = [CardType.Artifact];
    land.grantAbility({ parts: { AbilityPart_SkipStep: { step: "Untap" } } }, land);
    game.addExtraTurn(player);
    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    expect(game.currentStepIndex).toBe(StepIndex.Upkeep);
    expect(records.thisTurn(GameRecordType.TurnStarted)).toMatchObject([
        { player, controlledPermanents: [{ name: "Forest", types: [CardType.Artifact], tapped: false }] },
    ]);
    expect(first.controlledPermanents[0].types).toEqual([CardType.Land]);
});

test("zone queries match the controller, type and token status on the requested side of a move", () => {
    const [owner, opponent] = game.players;
    const token = moveTestCard(new CardObject(new Card(bear, owner, CardKind.Token)), owner.battlefield);
    token.controller = opponent;
    token.types = [CardType.Artifact];
    token.subtypes = ["Zombie"];
    token.tapped = true;
    const source = addTestCard(bear, owner, owner.battlefield);
    moveTestCard(token, owner.graveyard);
    const ability = makeAbility({ parts: { AbilityPart_CountEvents: [
        { event: { type: GameRecordType.ZoneChanged,
            after: { zone: ZoneKind.Battlefield, controlledBy: "THIS.controller", object: "TOKEN",
                predicate: { cardType: CardType.Creature, token: true, tapped: false, anyOf: [{ colour: "U" }, { cardSubtype: "Bear" }] } },
        }, saveAs: "TOKEN_ENTRIES" },
        { event: { type: GameRecordType.ZoneChanged,
            before: { zone: ZoneKind.Battlefield, controlledBy: "OPPONENT", predicate: { cardType: CardType.Artifact, token: true, tapped: true, cardSubtype: "Zombie", manaValueEquals: "VALUE" } },
            after: { zone: ZoneKind.Graveyard },
        }, saveAs: "ARTIFACTS_LOST" },
    ] } }, source);
    ability.slate.VALUE = [2];
    ability.slate.OPPONENT = [opponent];
    ability.slate.TOKEN = [token];
    ability.fireSignal("default");
    expect(ability.slate.TOKEN_ENTRIES).toEqual([1]);
    expect(ability.slate.ARTIFACTS_LOST).toEqual([1]);

    ability.slate.OPPONENT = [owner];
    ability.slate.TOKEN = [source];
    ability.fireSignal("default");
    expect(ability.slate.TOKEN_ENTRIES).toEqual([0]);
    expect(ability.slate.ARTIFACTS_LOST).toEqual([0]);
});

test("a departure predicate compares the permanent's last power and toughness against a slate value", () => {
    const [player] = game.players;
    const creature = addTestCard(bear, player, player.battlefield);
    creature.power = 4;
    creature.toughness = 1;
    const card = moveTestCard(creature, player.graveyard);
    const ability = makeAbility({ parts: { AbilityPart_CountEvents: {
        event: { type: GameRecordType.ZoneChanged, before: { zone: ZoneKind.Battlefield, predicate: {
            power: { operator: ComparisonOperator.GreaterThan, compareTo: "LIMIT" },
            toughness: { operator: ComparisonOperator.LessThan, compareTo: "LIMIT" },
        } } }, saveAs: "MATCHES",
    } } }, card);
    for (const [limit, expected] of [[undefined, 0], [1, 0], [2, 1], [4, 0]]) {
        ability.slate.LIMIT = [limit];
        ability.fireSignal("default");
        expect(ability.slate.MATCHES).toEqual([expected]);
    }
});

test("entrants see continuous effects from simultaneous arrivals and departures keep their pre-move types", () => {
    const [player, opponent] = game.players;
    const first = addTestCard(bear, player, player.hand);
    const second = addTestCard(bear, opponent, opponent.hand);
    gameEventManager.effects.layers.register({
        select: () => opponent.battlefield.objects.length ? player.battlefield.objects : [],
        changes: [change(Layer.Type, () => [] as const, state => { state.types = [...state.types, CardType.Artifact]; })],
    });
    const enter = new GameEvent_ChangeCardZone(first, player.battlefield);
    gameEventManager.performSimultaneous([enter, new GameEvent_ChangeCardZone(second, opponent.battlefield)]);
    const leave = new GameEvent_ChangeCardZone(enter.newObject, player.graveyard);
    gameEventManager.performSimultaneous([new GameEvent_ChangeCardZone(opponent.battlefield.objects[0], opponent.graveyard), leave]);
    const moves = records.thisTurn(GameRecordType.ZoneChanged);
    expect(moves.find(move => move.cause === enter).after.types).toContain(CardType.Artifact);
    expect(moves.find(move => move.cause === leave).before.types).toContain(CardType.Artifact);
    expect(moves.find(move => move.cause === leave).after.types).toEqual([CardType.Creature]);
});

test("a departure predicate reads tap status and sacrifice restrictions before the simultaneous event", () => {
    const [player] = game.players;
    const creature = addTestCard(bear, player, player.battlefield);
    const source = addTestCard(bear, player, player.hand);
    const ability = makeAbility({ parts: { AbilityPart_CountEvents: {
        event: { type: GameRecordType.ZoneChanged, before: { predicate: {
            onBattlefield: true, tapped: false, canBeSacrificed: false, baseSubtype: "Bear",
        } }, after: { zone: ZoneKind.Graveyard } }, saveAs: "MATCHES",
    } } }, source);
    const forbidSacrifice = (check: EventCheck) => check.removeWhere(event =>
        event instanceof GameEvent_SacrificePermanent && event.permanent === creature);
    gameEventManager.onCheck(forbidSacrifice);
    try {
        gameEventManager.performSimultaneous([new GameEvent_TapCard(creature), new GameEvent_ChangeCardZone(creature, player.graveyard)]);
    } finally {
        gameEventManager.offCheck(forbidSacrifice);
    }
    moveTestCard(addTestCard(bear, player, player.battlefield), player.graveyard);
    ability.fireSignal("default");
    expect(ability.slate.MATCHES).toEqual([1]);
});

test("damage queries distinguish the source, the recipient, and the number of damage events", () => {
    const [player, opponent] = game.players;
    const source = addTestCard(bear, player, player.battlefield);
    const other = addTestCard(bear, opponent, opponent.battlefield);
    const ability = makeAbility({ parts: { AbilityPart_CountEvents: {
        event: { type: GameRecordType.DamageDealt, source: "THIS", recipient: "RECIPIENT" }, saveAs: "HITS",
    } } }, source);
    gameEventManager.addEvent(new GameEvent_DealDamage(source, opponent, 3));
    gameEventManager.addEvent(new GameEvent_DealDamage(other, opponent, 1));
    gameEventManager.addEvent(new GameEvent_DealDamage(source, other, 1));
    gameEventManager.addEvent(new GameEvent_DealDamage(source, opponent, 2));
    for (const [recipient, count] of [[opponent, 2], [other, 1], [player, 0]] as const) {
        ability.slate.RECIPIENT = [recipient];
        ability.fireSignal("default");
        expect(ability.slate.HITS).toEqual([count]);
    }
    delete ability.slate.RECIPIENT;
    ability.fireSignal("default");
    expect(ability.slate.HITS).toEqual([0]);
});
