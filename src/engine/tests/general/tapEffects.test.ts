import { makeAbility } from "@engine/abilities";
import { GameEvent_UntapCard } from "@engine/events/GameEvent_UntapCard";
import { GameEvent_TapCard } from "@engine/events/GameEvent_TapCard";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import Game,{ game } from "@engine/Game";
import { type Permanent,StackAbility } from "@engine/GameObject";
import { addTestCard,GRIZZLY_BEARS,moveTestCard } from "@engine/tests/testData";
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
    gameEventManager.onGamePerformed<GameEvent_UntapCard>(GameEventType.UntapCard, event => events.push(event.permanent));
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
        AbilityPart_PreventUntapDuringUntapStep: { permanentsFrom: "SELECTED" },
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
