import Game,{ game } from "@engine/Game";
import { OptionalDecision } from "@engine/events/GameEvent_ResolutionChoice";
import { StepIndex } from "@engine/Step";
import { BASIC_DECK } from "@engine/tests/testData";

function openingHands() {
    Game.init();
    const human = game.addPlayer(BASIC_DECK);
    const ai = game.addPlayer(BASIC_DECK);
    game.startGame({ allowAutoSkip: false, mulligans: true });
    return { human, ai };
}

test("each seat can keep seven and the first turn waits for both keeps", () => {
    const { human, ai } = openingHands();
    const hands = game.players.map(player => [...player.hand.objects]);
    expect(game.currentStepIndex).toBe(StepIndex.OpeningHand);
    expect(game.priorityPlayer).toBeNull();
    expect(game.advance(null)).toBe(false);
    const botDecision = game.currentDecision(ai);
    expect(botDecision).toBeTruthy();
    game.pendingOptionalChoice.submit(human, OptionalDecision.Decline);
    expect(game.currentDecision(human)).toBeNull();
    expect(game.currentStepIndex).toBe(StepIndex.OpeningHand);
    expect(game.submitDecision(ai, botDecision.id, 0)).toBe(true);
    expect(game.currentStepIndex).toBe(StepIndex.Untap);
    expect(game.players.map(player => player.hand.objects)).toEqual(hands);
});

test("two mulligans redraw seven each time and bottom two in the chosen draw order", () => {
    const { human, ai } = openingHands();
    game.submitDecision(ai, game.currentDecision(ai).id, 0);
    const aiHand = [...ai.hand.objects];
    const original = new Set([...human.hand.objects, ...human.library.objects].map(object => object.card));
    const shuffle = vi.spyOn(human.library, "shuffle");
    for (let n = 1; n <= 2; n++) {
        const oldHand = [...human.hand.objects];
        game.pendingOptionalChoice.submit(human, OptionalDecision.Accept);
        expect(shuffle).toHaveBeenCalledTimes(n);
        expect(oldHand.every(card => card.retired)).toBe(true);
        expect(human.hand.objects).toHaveLength(7);
        expect(game.pendingOptionalChoice.declineLabel).toBe(`Keep ${7 - n}`);
    }
    game.pendingOptionalChoice.submit(human, OptionalDecision.Decline);
    const hand = [...human.hand.objects];
    const { id } = game.currentDecision(human);
    expect(game.submitDecision(ai, id, [4, 2])).toBe(false);
    expect(game.submitDecision(human, id, [2])).toBe(false);
    expect(game.submitDecision(human, id, [2, 2])).toBe(false);
    expect(game.submitDecision(human, id, [4, 2])).toBe(true);
    expect(human.library.objects.slice(0, 2).map(object => object.card)).toEqual([hand[2].card, hand[4].card]);
    expect(human.hand.objects).toEqual(hand.filter((_, i) => i !== 4 && i !== 2));
    expect(new Set([...human.hand.objects, ...human.library.objects].map(object => object.card))).toEqual(original);
    expect(ai.hand.objects).toEqual(aiHand);
    expect(game.currentStepIndex).toBe(StepIndex.Untap);
});

test("a seventh mulligan requires bottoming the entire hand and ends redraws", () => {
    const { human, ai } = openingHands();
    game.submitDecision(ai, game.currentDecision(ai).id, 0);
    for (let n = 0; n < 7; n++) game.pendingOptionalChoice.submit(human, OptionalDecision.Accept);
    expect(game.pendingOptionalChoice).toBeNull();
    expect(game.pendingResolutionChoice.count).toBe(7);
    game.pendingResolutionChoice.submit(human, [...human.hand.objects]);
    expect(human.hand.objects).toHaveLength(0);
    expect(human.library.objects).toHaveLength(BASIC_DECK.length);
    expect(game.currentStepIndex).toBe(StepIndex.Untap);
});

test("redraws wait for all declarations and both bottom choices can be outstanding", () => {
    const { human, ai } = openingHands();
    const humanHand = [...human.hand.objects];
    const botHand = [...ai.hand.objects];
    const first = game.currentDecision(human);
    const second = game.currentDecision(ai);
    expect(game.submitDecision(ai, first.id, 1)).toBe(false);
    expect(game.submitDecision(ai, second.id, 1)).toBe(true);
    expect(ai.hand.objects).toEqual(botHand);
    expect(game.submitDecision(human, first.id, 1)).toBe(true);
    expect([...botHand, ...humanHand].every(card => card.retired)).toBe(true);
    expect(game.submitDecision(ai, second.id, 1)).toBe(false);
    for (const seat of [human, ai]) expect(game.submitDecision(seat, game.currentDecision(seat).id, 0)).toBe(true);
    const humanBottom = game.currentDecision(human);
    const aiBottom = game.currentDecision(ai);
    expect(game.submitDecision(ai, aiBottom.id, [2])).toBe(true);
    expect(game.currentStepIndex).toBe(StepIndex.OpeningHand);
    expect(game.submitDecision(human, humanBottom.id, [0])).toBe(true);
    expect(game.players.map(seat => seat.hand.objects.length)).toEqual([6, 6]);
    expect(game.currentStepIndex).toBe(StepIndex.Untap);
});
