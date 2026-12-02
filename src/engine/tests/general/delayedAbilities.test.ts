import { createDelayedAbility } from "@engine/abilities/createDelayedAbility";
import { TargetTypeKeys } from "@engine/actions/PlayerActionManager";
import { GameEvent_GoToStep,GameEvent_TapCard } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import Game,{ game } from "@engine/Game";
import { TriggeredStackAbility } from "@engine/GameObject";
import { StepIndex } from "@engine/Step";
import { addTestCard,BASIC_DECK,GRIZZLY_BEARS,moveTestCard,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import { cardData } from "~/index";

test.each([false, true])("a delayed trigger captures named values and chooses its own target at the specified step (countered = %s)", countered => {
    Game.init();
    const player = game.addPlayer(BASIC_DECK);
    const opponent = game.addPlayer(BASIC_DECK);
    startMainPhase({ openingHandSize: 0 });
    const source = addTestCard({ ...cardData[GRIZZLY_BEARS], abilities: [{ parts: {} }] }, player, player.battlefield);
    const creator = source.abilities[0];
    const amount = [3];
    creator.slate.AMOUNT = amount;
    creator.slate.UNRELATED = [opponent];
    createDelayedAbility(creator, { parts: {
        AbilityPart_Trigger_StepStart: { step: "End", player: "CONTROLLER", outSignal: "GAIN" },
        AbilityPart_Target: { targets: [{ validTargets: [TargetTypeKeys.Player], saveAs: "TARGET" }] },
        AbilityPart_Effect_GainLife: { inSignal: "GAIN", target: "TARGET", amount: "AMOUNT" },
    } }, ["AMOUNT"]);
    expect(game.stack.objects).toHaveLength(0);
    expect(game.pendingTargeter).toBeNull();

    amount[0] = 9;
    source.controller = opponent;
    moveTestCard(source, player.graveyard);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
    expect(game.pendingTargeter.player).toBe(player);
    game.pendingTargeter.onTargeted([opponent]);

    const [trigger] = game.stack.objects;
    assert.instanceOf(trigger, TriggeredStackAbility);
    expect(trigger.source).toBe(source);
    expect(trigger.controller).toBe(player);
    expect(trigger.ability.slate.AMOUNT).toEqual([3]);
    expect(trigger.ability.slate.UNRELATED).toBeUndefined();
    if (countered)
        game.stack.onLeave(trigger);
    else
        passPriorityRound();
    expect(opponent.life).toBe(countered ? 20 : 23);
    expect(game.observe(opponent).recentPublicActions).toContainEqual(expect.objectContaining({
        type: GameRecordType.TriggerTargetsChosen, player: player.id, targets: [expect.objectContaining({ id: opponent.id })],
    }));

    // Reach the same player's next end step; removing the trigger does not arm it again.
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
    expect(game.currentTurnPlayer()).toBe(player);
    expect(game.pendingTargeter).toBeNull();
    expect(game.stack.objects).toHaveLength(0);
    expect(game.observe(opponent).recentPublicActions).toEqual([]);
});

test("a spell countered before resolution never creates its delayed ability", () => {
    Game.init();
    const player = game.addPlayer(BASIC_DECK);
    const opponent = game.addPlayer(BASIC_DECK);
    startMainPhase({ openingHandSize: 0 });
    const card = addTestCard(cardData.find(def => def.name === "Siren's Call"), player, player.hand);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
    expect(game.stack.spellCast(player, card)).toBe(true);
    const counter = addTestCard(cardData.find(def => def.name === "Counterspell"), opponent, opponent.hand);
    expect(game.stack.spellCast(opponent, counter, [game.stack.objects[0]])).toBe(true);
    passPriorityRound();
    expect(player.graveyard.objects.map(object => object.card)).toContain(card.card);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
    expect(game.stack.objects).toHaveLength(0);
});

test("a delayed effect checks the remembered permanent's state when its trigger resolves", () => {
    Game.init();
    const player = game.addPlayer(BASIC_DECK);
    game.addPlayer(BASIC_DECK);
    startMainPhase();
    const source = addTestCard({ ...cardData[GRIZZLY_BEARS], abilities: [{ parts: {} }] }, player, player.battlefield);
    const subject = addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
    const creator = source.abilities[0];
    creator.slate.SUBJECT = [subject];
    createDelayedAbility(creator, { parts: {
        AbilityPart_Trigger_StepStart: { step: "End" },
        AbilityPart_SelectObjects: { target: "SUBJECT", predicate: { tapped: true }, saveAs: "TAPPED", outSignal: "DESTROY" },
        AbilityPart_Effect_DestroyPermanents: { inSignal: "DESTROY", permanentsFrom: "TAPPED" },
    } }, ["SUBJECT"]);

    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
    expect(game.stack.objects).toHaveLength(1);
    expect(subject.tapped).toBe(false);
    gameEventManager.addEvent(new GameEvent_TapCard(subject));
    passPriorityRound();
    expect(player.graveyard.objects.map(object => object.card)).toContain(subject.card);
});
