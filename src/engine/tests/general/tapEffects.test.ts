import { PlayerActions } from "@engine/actions";
import { ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { makeAbility } from "@engine/abilities";
import { GameEvent_UntapCard } from "@engine/events/GameEvent_UntapCard";
import { GameEvent_UntapForTurn } from "@engine/events/GameEvent_UntapForTurn";
import { GameEvent_TapCard } from "@engine/events/GameEvent_TapCard";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import Game,{ game } from "@engine/Game";
import { type Permanent,StackAbility } from "@engine/GameObject";
import { chooseTriggerOrder, addTestCard,GRIZZLY_BEARS,moveTestCard,startMainPhase } from "@engine/tests/testData";
import { CardType } from "~/defs";
import { cardData } from "~/index";

test("each tap trigger stores its own permanent when two permanents tap simultaneously", () => {
    Game.init();
    const player = game.addPlayer([]);
    const creature = cardData[GRIZZLY_BEARS];
    const first = addTestCard(creature, player, player.battlefield);
    const second = addTestCard(creature, player, player.battlefield);
    addTestCard({ ...creature, abilities: [{ parts: {
        AbilityPart_Trigger_BecomesTapped: { storeAs: "TAPPED" },
    } }] }, player, player.battlefield);
    gameEventManager.performSimultaneous([new GameEvent_TapCard(first), new GameEvent_TapCard(second)]);
    game.checkState();
    chooseTriggerOrder();
    const triggered = game.stack.objects.filter(object => object instanceof StackAbility);
    expect(triggered.map(trigger => trigger.ability.slate.TAPPED)).toEqual([[first], [second]]);
});

test("tapping a selection produces one simultaneous batch for its untapped permanents", () => {
    Game.init();
    const player = game.addPlayer([]);
    const creature = cardData[GRIZZLY_BEARS];
    const first = addTestCard(creature, player, player.battlefield);
    const second = addTestCard(creature, player, player.battlefield);
    const tapped = addTestCard(creature, player, player.battlefield);
    const inHand = addTestCard(creature, player, player.hand);
    gameEventManager.addEvent(new GameEvent_TapCard(tapped));

    const batches: Permanent[][] = [];
    gameEventManager.records.onBatch(events => {
        const taps = events.filter(event => event.type === GameRecordType.BecomesTapped);
        if (taps.length)
            batches.push(taps.map(event => event.permanent));
    });
    const ability = makeAbility({ parts: { AbilityPart_Effect_TapPermanents: { permanentsFrom: "SELECTED" } } }, first);
    ability.slate.SELECTED = [first, tapped, inHand, second];
    ability.fireSignal("default");

    expect(batches).toEqual([[first, second]]);
    expect(first.tapped && second.tapped && tapped.tapped).toBe(true);
});

test("untapping a selection emits events only for tapped permanents on the battlefield", () => {
    Game.init();
    const player = game.addPlayer([]);
    const creature = cardData[GRIZZLY_BEARS];
    const first = addTestCard(creature, player, player.battlefield);
    const second = addTestCard(creature, player, player.battlefield);
    const untapped = addTestCard(creature, player, player.battlefield);
    const inHand = addTestCard(creature, player, player.hand);
    gameEventManager.performSimultaneous([new GameEvent_TapCard(first), new GameEvent_TapCard(second)]);
    const events: Permanent[] = [];
    gameEventManager.records.on(GameRecordType.BecomesUntapped, event => events.push(event.permanent));
    const ability = makeAbility({ parts: { AbilityPart_Effect_UntapPermanents: { permanentsFrom: "SELECTED" } } }, first);
    ability.slate.SELECTED = [first, inHand, untapped, second];
    ability.fireSignal("default");

    expect(events).toEqual([first, second]);
    expect(first.tapped || second.tapped || untapped.tapped).toBe(false);
});

test("an untap-step restriction follows its selected permanents and ends with its source", () => {
    Game.init();
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const creature = cardData[GRIZZLY_BEARS];
    const first = addTestCard(creature, player, player.battlefield);
    const second = addTestCard(creature, opponent, opponent.battlefield);
    const source = addTestCard({ ...creature, abilities: [{ parts: {
        AbilityPart_PreventUntapDuringUntapStep: { continuous: true, permanentsFrom: "SELECTED" },
    } }] }, opponent, opponent.battlefield);
    const { slate } = source.abilities[0];
    slate.SELECTED = [first, second];
    game.startGame();
    const canUntap = (permanent: Permanent) => gameEventManager.checkEvent(new GameEvent_UntapCard(permanent));
    expect(canUntap(first)).toBe(false);
    expect(canUntap(second)).toBe(true);
    slate.SELECTED = [second];
    expect(canUntap(first)).toBe(true);
    slate.SELECTED = [first];
    moveTestCard(source, opponent.graveyard);
    expect(canUntap(first)).toBe(true);
});

test("the turn-based untap commits all permanents before observers see the first untap", () => {
    Game.init();
    const player = game.addPlayer([]);
    const creatures = Array.from({ length: 2 }, () => addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield));
    creatures.forEach(card => { card.tapped = true; });
    const observe = vi.fn(() => expect(creatures.every(card => !card.tapped)).toBe(true));
    gameEventManager.records.on(GameRecordType.BecomesUntapped, observe);

    game.startGame();

    expect(observe).toHaveBeenCalledTimes(2);
});

test.each([true, false])("overlapping untap limits count a land creature toward both limits when chosen: %s", chooseBothTypes => {
    Game.init();
    const player = game.addPlayer([]);
    const add = (...types: CardType[]) => addTestCard({ ...cardData[GRIZZLY_BEARS], types }, player, player.battlefield);
    const land = add(CardType.Land);
    const creature = add(CardType.Creature);
    const landCreature = add(CardType.Land, CardType.Creature);
    const cards = [land, creature, landCreature];
    for (const card of cards) card.tapped = true;
    const source = add(CardType.Enchantment);
    for (const cardType of [CardType.Land, CardType.Creature])
        source.grantAbility({ parts: { AbilityPart_LimitUntapStepToOne: { predicate: { cardType } } } }, source);

    game.startGame();
    expect(new Set(game.pendingResolutionChoice.options)).toEqual(new Set(cards));
    game.pendingResolutionChoice.submit(player, [chooseBothTypes ? landCreature : creature]);

    expect(game.pendingResolutionChoice).toBeNull();
    expect(cards.map(card => card.tapped)).toEqual([chooseBothTypes, chooseBothTypes, !chooseBothTypes]);
});

test("independent untap choices finish before the original turn-based untap is performed once", () => {
    Game.init();
    const player = game.addPlayer([]);
    const add = (type: CardType) => addTestCard({ ...cardData[GRIZZLY_BEARS], types: [type] }, player, player.battlefield);
    const lands = [add(CardType.Land), add(CardType.Land)];
    const creatures = [add(CardType.Creature), add(CardType.Creature)];
    const cards = [...lands, ...creatures];
    for (const card of cards) card.tapped = true;
    const source = add(CardType.Enchantment);
    for (const cardType of [CardType.Land, CardType.Creature])
        source.grantAbility({ parts: { AbilityPart_LimitUntapStepToOne: { predicate: { cardType } } } }, source);

    const untap = new GameEvent_UntapForTurn(player);
    const performed = vi.fn();
    gameEventManager.onGamePerformed(GameEventType.UntapForTurn, performed);
    expect(gameEventManager.checkEvent(untap)).toBe(true);
    expect(game.pendingResolutionChoice).toBeNull();

    gameEventManager.addEvent(untap);
    game.pendingResolutionChoice.submit(player, [creatures[0]]);
    expect(game.pendingResolutionChoice.options).toEqual(lands);
    expect(performed).not.toHaveBeenCalled();
    expect(cards.every(card => card.tapped)).toBe(true);

    game.pendingResolutionChoice.submit(player, [lands[1]]);
    expect(game.pendingResolutionChoice).toBeNull();
    expect(performed).toHaveBeenCalledExactlyOnceWith(untap);
    expect(cards.map(card => card.tapped)).toEqual([true, false, false, true]);
});

test("simultaneous taps resolve replacement choices in turn order before publishing either tap", () => {
    Game.init();
    const players = [game.addPlayer([]), game.addPlayer([])];
    startMainPhase();
    const cards = players.map(player => addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield));
    const batches: Permanent[][] = [];
    gameEventManager.records.onBatch(records => {
        const taps = records.filter(record => record.type === GameRecordType.BecomesTapped);
        if (taps.length) batches.push(taps.map(record => record.permanent));
    });
    const applied: string[] = [];
    for (const label of ["First", "Second"])
        gameEventManager.effects.startContinuous(makeAbility({ parts: {} }, cards[0]), {
            kind: ContinuousEffectKind.EventCheck, playerOrdered: check => {
                if (check.event instanceof GameEvent_TapCard)
                    check.replace(check.event, { player: check.event.permanent.controller, label, onApply: () => applied.push(label) });
            },
        });
    gameEventManager.performSimultaneous([...cards].reverse().map(card => new GameEvent_TapCard(card)));
    for (const [i, player] of players.entries()) {
        const choice = game.pendingReplacementChoice;
        if (choice?.kind !== ResolutionChoiceKind.ReplacementOrder) throw new Error("Expected a replacement choice");
        expect(choice.player).toBe(player);
        expect(cards.some(card => card.tapped)).toBe(false);
        expect(batches).toEqual([]);
        choice.submit(player, i);
    }
    expect(applied).toEqual(["First", "Second", "Second", "First"]);
    expect(batches).toEqual([[cards[1], cards[0]]]);
});

test("casting waits for a replaced tap cost before activating the next mana source and paying for the spell", () => {
    Game.init();
    const player = game.addPlayer([]);
    startMainPhase();
    const forest = cardData.find(card => card.name === "Forest");
    const lands = [0, 1].map(() => addTestCard(forest, player, player.battlefield));
    const bears = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);
    const outcomes: GameRecordType[] = [];
    gameEventManager.records.onBatch(records => outcomes.push(...records.map(record => record.type)));
    for (const label of ["Apply", "Skip"])
        gameEventManager.effects.startContinuous(lands[0].abilities[0], {
            kind: ContinuousEffectKind.EventCheck, playerOrdered: check => {
                if (check.event instanceof GameEvent_TapCard && check.event.permanent === lands[0])
                    check.replace(label === "Skip" ? undefined : check.event, { player, label });
            },
        });
    new PlayerActions.PlayCard(bears).perform(player);
    const choice = game.pendingReplacementChoice;
    if (choice?.kind !== ResolutionChoiceKind.ReplacementOrder) throw new Error("Expected a replacement choice");
    expect(lands.some(land => land.tapped)).toBe(false);
    expect(outcomes).not.toContain(GameRecordType.AbilityActivated);
    expect(outcomes).not.toContain(GameRecordType.SpellCast);
    choice.submit(player, choice.options.indexOf("Skip"));
    expect(game.pendingReplacementChoice).toBeNull();
    expect(lands.map(land => land.tapped)).toEqual([false, true]);
    expect(outcomes.filter(type => type === GameRecordType.AbilityActivated)).toHaveLength(2);
    expect(outcomes.filter(type => type === GameRecordType.SpellCast)).toHaveLength(1);
    expect(game.stack.objects.at(-1)).toMatchObject({ card: bears.card });
    expect(player.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
});
