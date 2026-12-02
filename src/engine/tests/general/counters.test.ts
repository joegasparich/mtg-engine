import { makeAbility } from "@engine/abilities";
import { CopyUtility } from "@engine/CopyUtility";
import { CounterKind,CounterOperation } from "@engine/Counters";
import { GameEvent_ChangeCounters,GameRecordType,OptionalDecision } from "@engine/events";
import gameEventManager,{ type EventCheck } from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import { addTestCard,GRIZZLY_BEARS,moveTestCard,startMainPhase } from "@engine/tests/testData";
import { CardType } from "~/defs";
import { cardData } from "~/index";

beforeEach(() => {
    Game.init();
    game.addPlayer([]);
    game.addPlayer([]);
});

test("entry counters are put in the same batch as the zone change and obey placement restrictions", () => {
    const [player] = game.players;
    const def = { ...cardData[GRIZZLY_BEARS], abilities: [{ parts: {
        AbilityPart_EntersWithCounters: { kind: CounterKind.PlusOnePlusOne, amount: 2 },
    } }] };
    const first = addTestCard(def, player, player.battlefield);
    expect(gameEventManager.records.batchesThisTurn.at(-1)).toMatchObject([
        { type: GameRecordType.ZoneChanged, newObject: first, after: { power: 4, toughness: 4 } },
        { type: GameRecordType.CountersPut, holder: first, kind: CounterKind.PlusOnePlusOne, amount: 2 },
    ]);
    const stopPlacement = (check: EventCheck) => check.removeWhere(event => event instanceof GameEvent_ChangeCounters);
    gameEventManager.onCheck(stopPlacement);
    try {
        const second = addTestCard(def, player, player.battlefield);
        expect(second.counters.size).toBe(0);
        expect(gameEventManager.records.batchesThisTurn.at(-1)).toMatchObject([
            { type: GameRecordType.ZoneChanged, newObject: second, after: { power: 2, toughness: 2 } },
        ]);
    } finally { gameEventManager.offCheck(stopPlacement); }
});

test("counter kinds stack independently, and removal reports only counters actually removed", () => {
    const [player] = game.players;
    const card = addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
    const put = vi.fn(), remove = vi.fn();
    gameEventManager.records.on(GameRecordType.CountersPut, put);
    gameEventManager.records.on(GameRecordType.CountersRemoved, remove);
    for (const amount of [2, 1])
        gameEventManager.addEvent(new GameEvent_ChangeCounters(card, CounterKind.Corpse, CounterOperation.Put, amount));
    gameEventManager.addEvent(new GameEvent_ChangeCounters(card, CounterKind.PlusOnePlusOne, CounterOperation.Put, 2));
    expect(card.counters.get(CounterKind.Corpse)).toBe(3);
    expect(card.characteristics).toMatchObject({ power: 4, toughness: 4, basePower: 2, baseToughness: 2 });
    for (const amount of [0, -1, 0.5, Infinity, NaN, Number.MAX_SAFE_INTEGER])
        gameEventManager.addEvent(new GameEvent_ChangeCounters(card, CounterKind.Corpse, CounterOperation.Put, amount));
    expect(put.mock.calls.map(([event]) => event.amount)).toEqual([2, 1, 2]);
    const ability = makeAbility({ parts: { AbilityPart_Effect_ChangeCounters: {
        recipient: "THIS", kind: CounterKind.Corpse, operation: CounterOperation.Remove, amount: 5,
    } } }, card);
    ability.fireSignal("default");
    ability.fireSignal("default");
    expect(remove).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ holder: card, kind: CounterKind.Corpse, amount: 3 }));
    expect(card.counters).toEqual(new Map([[CounterKind.PlusOnePlusOne, 2]]));
});

test("a counter count can be read into the slate and refreshed separately from placing counters", () => {
    const [player] = game.players;
    const card = addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
    const ability = makeAbility({ parts: {
        AbilityPart_ReadCounterCount: { inSignal: "READ", holder: "THIS", kind: CounterKind.Wind, saveAs: "COUNT" },
    } }, card);

    ability.fireSignal("READ");
    expect(ability.slate.COUNT).toEqual([0]);
    gameEventManager.addEvent(new GameEvent_ChangeCounters(card, CounterKind.Wind, CounterOperation.Put, 2));
    gameEventManager.addEvent(new GameEvent_ChangeCounters(card, CounterKind.Corpse, CounterOperation.Put, 3));
    expect(ability.slate.COUNT).toEqual([0]);
    ability.fireSignal("READ");
    expect(ability.slate.COUNT).toEqual([2]);

    const returned = moveTestCard(moveTestCard(card, player.graveyard), player.battlefield);
    ability.fireSignal("READ");
    expect(ability.slate.COUNT).toEqual([2]);
    expect(returned.counters.size).toBe(0);
});

test("counters stay with an object through control and copy changes and cease to exist on zone change", () => {
    const [player, opponent] = game.players;
    const original = addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
    const copy = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
    gameEventManager.addEvent(new GameEvent_ChangeCounters(original, CounterKind.PlusOnePlusOne, CounterOperation.Put, 3));
    gameEventManager.addEvent(new GameEvent_ChangeCounters(copy, CounterKind.Corpse, CounterOperation.Put, 1));
    CopyUtility.becomeCopyOf(copy, original);
    expect(copy.power).toBe(2);
    expect(copy.counters).toEqual(new Map([[CounterKind.Corpse, 1]]));
    original.controller = opponent;
    expect(original.power).toBe(5);
    original.types = [CardType.Artifact];
    expect(original.counters.get(CounterKind.PlusOnePlusOne)).toBe(3);
    original.types = [CardType.Creature];
    expect(original.power).toBe(5);
    const removed = vi.fn();
    gameEventManager.records.on(GameRecordType.CountersRemoved, removed);
    const returned = moveTestCard(moveTestCard(original, player.graveyard), player.battlefield);
    expect(returned.counters.size).toBe(0);
    expect(returned.power).toBe(2);
    expect(gameEventManager.performImmediate(new GameEvent_ChangeCounters(original, CounterKind.Corpse, CounterOperation.Put, 1))).toBe(false);
    expect(removed).not.toHaveBeenCalled();
});

test("an activation cost must remove the full number and obey removal restrictions", () => {
    const [player] = game.players;
    startMainPhase();
    const source = addTestCard({ ...cardData[GRIZZLY_BEARS], abilities: [{ parts: {
        AbilityPart_Activate_RemoveCounters: { kind: CounterKind.Corpse, amount: 2 },
    } }] }, player, player.battlefield);
    const [ability] = source.abilities;
    const put = () => gameEventManager.addEvent(new GameEvent_ChangeCounters(source, CounterKind.Corpse, CounterOperation.Put, 1));
    put();
    expect(ability.canActivate()).toBe(false);
    expect(ability.payActivationCost()).toBe(false);
    put();
    const prevent = (check: EventCheck) => check.removeWhere(event => event instanceof GameEvent_ChangeCounters
        && event.operation === CounterOperation.Remove);
    gameEventManager.onCheck(prevent);
    try {
        expect(ability.canActivate()).toBe(false);
        expect(ability.payActivationCost()).toBe(false);
        expect(source.counters.get(CounterKind.Corpse)).toBe(2);
    } finally { gameEventManager.offCheck(prevent); }
    expect(ability.canActivate()).toBe(true);
    expect(ability.payActivationCost()).toBe(true);
    expect(source.counters.size).toBe(0);
});

test("an optional counter payment requires the full legal cost on the original permanent", () => {
    const [player] = game.players;
    const source = addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
    const ability = makeAbility({ parts: {
        AbilityPart_Effect_ChooseCounterPayment: { kind: CounterKind.Corpse, amount: 2, onPaySignal: "PAID" },
        AbilityPart_SaveValue: { inSignal: "PAID", saveAs: "PAID", literal: true },
    } }, source);
    const put = () => gameEventManager.addEvent(new GameEvent_ChangeCounters(source, CounterKind.Corpse, CounterOperation.Put, 1));
    put();
    ability.fireSignal("default");
    expect(game.pendingOptionalChoice).toBeNull();
    put();
    const prevent = (check: EventCheck) => check.removeWhere(event => event instanceof GameEvent_ChangeCounters
        && event.operation === CounterOperation.Remove);
    gameEventManager.onCheck(prevent);
    try {
        ability.fireSignal("default");
        expect(game.pendingOptionalChoice).toBeNull();
    } finally { gameEventManager.offCheck(prevent); }
    ability.fireSignal("default");
    game.pendingOptionalChoice.submit(player, OptionalDecision.Accept);
    expect(source.counters.size).toBe(0);
    expect(ability.slate.PAID).toEqual([true]);
    put();
    put();
    moveTestCard(source, player.graveyard);
    ability.fireSignal("default");
    expect(game.pendingOptionalChoice).toBeNull();
});

test("players and creature cards in other zones can receive counters independently", () => {
    const [player] = game.players;
    const hand = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);
    gameEventManager.performSimultaneous([
        new GameEvent_ChangeCounters(player, CounterKind.Corpse, CounterOperation.Put, 1),
        new GameEvent_ChangeCounters(hand, CounterKind.PlusOnePlusOne, CounterOperation.Put, 1),
    ]);
    expect(hand.power).toBe(3);
    expect(player.counters).toEqual(new Map([[CounterKind.Corpse, 1]]));
    expect(moveTestCard(hand, player.battlefield).counters.size).toBe(0);
});

test("each kind of power/toughness counter applies independently in layer 7c", () => {
    const [player] = game.players;
    const bear = addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
    const change = (kind: CounterKind, operation: CounterOperation, amount: number) =>
        gameEventManager.addEvent(new GameEvent_ChangeCounters(bear, kind, operation, amount));
    change(CounterKind.PlusOnePlusZero, CounterOperation.Put, 3);
    change(CounterKind.PlusOnePlusOne, CounterOperation.Put, 2);
    expect([bear.power, bear.toughness]).toEqual([7, 4]);
    change(CounterKind.PlusOnePlusZero, CounterOperation.Remove, 3);
    expect([bear.power, bear.toughness]).toEqual([4, 4]);
    change(CounterKind.PlusOnePlusZero, CounterOperation.Put, 1);
    change(CounterKind.PlusOnePlusOne, CounterOperation.Remove, 2);
    expect([bear.power, bear.toughness]).toEqual([3, 2]);
});

test("opposing +1/+1 and -1/-1 counters are removed together even on a noncreature permanent", () => {
    const [player] = game.players;
    const bear = addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
    bear.types = [CardType.Artifact];
    gameEventManager.performSimultaneous([
        new GameEvent_ChangeCounters(bear, CounterKind.PlusOnePlusOne, CounterOperation.Put, 1),
        new GameEvent_ChangeCounters(bear, CounterKind.MinusOneMinusOne, CounterOperation.Put, 2),
    ]);
    game.checkState();
    expect(bear.counters).toEqual(new Map([[CounterKind.MinusOneMinusOne, 1]]));
    expect(gameEventManager.records.batchesThisTurn.at(-1)).toMatchObject([
        { type: GameRecordType.CountersRemoved, holder: bear, kind: CounterKind.PlusOnePlusOne, amount: 1 },
        { type: GameRecordType.CountersRemoved, holder: bear, kind: CounterKind.MinusOneMinusOne, amount: 1 },
    ]);
    bear.types = [CardType.Creature];
    expect(bear).toMatchObject({ power: 1, toughness: 1 });
});
