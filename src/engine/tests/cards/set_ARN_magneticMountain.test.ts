import { GameEvent_GoToNextTurn,GameEvent_GoToStep,GameEvent_UntapCard,ManaPaymentDecision } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import { StackAbility } from "@engine/GameObject";
import { ManaColour } from "@engine/mana";
import type Player from "@engine/Player";
import { DecisionKind } from "@engine/PlayerDecision";
import { StepIndex } from "@engine/Step";
import { addTestCard,moveTestCard,passPriorityRound,startMainPhase,stockLibrary } from "@engine/tests/testData";
import { cardData } from "~/index";

let controller: Player;
let opponent: Player;

const permanent = (name: string, player = opponent) => addTestCard(
    cardData.find(card => card.name === name), player, player.battlefield);
const tap = (...permanents: ReturnType<typeof permanent>[]) => {
    for (const card of permanents) card.tapped = true;
};
const event = gameEventManager.addEvent.bind(gameEventManager);

beforeEach(() => {
    Game.init();
    controller = game.addPlayer([]);
    opponent = game.addPlayer([]);
    for (const player of game.players) stockLibrary(player, 2);
    startMainPhase({ openingHandSize: 0 });
});

test("Magnetic Mountain stops blue creatures from untapping for either player", () => {
    const mountain = permanent("Magnetic Mountain", controller);
    const opponentCreature = permanent("Flying Men");
    const controllerCreature = permanent("Flying Men", controller);
    const bear = permanent("Grizzly Bears");
    tap(opponentCreature, controllerCreature, bear);

    event(new GameEvent_GoToNextTurn());
    expect(opponentCreature.tapped).toBe(true);
    expect(bear.tapped).toBe(false);

    event(new GameEvent_GoToStep(StepIndex.Upkeep));
    passPriorityRound();
    game.pendingResolutionChoice.submit(opponent, []);
    event(new GameEvent_GoToNextTurn());
    expect(controllerCreature.tapped).toBe(true);

    event(new GameEvent_GoToStep(StepIndex.Upkeep));
    event(new GameEvent_UntapCard(controllerCreature));
    expect(controllerCreature.tapped).toBe(false);

    moveTestCard(mountain, controller.graveyard);
    passPriorityRound();
    event(new GameEvent_GoToNextTurn());
    expect(opponentCreature.tapped).toBe(false);
});

test("Magnetic Mountain lets the upkeep player pay one combined cost for their chosen creatures", () => {
    const mountain = permanent("Magnetic Mountain", controller);
    const first = permanent("Flying Men");
    const second = permanent("Giant Tortoise");
    const unchosen = permanent("Air Elemental");
    const untapped = permanent("Water Elemental");
    const otherColour = permanent("Grizzly Bears");
    const otherController = permanent("Flying Men", controller);

    event(new GameEvent_GoToNextTurn());
    event(new GameEvent_GoToStep(StepIndex.Upkeep));
    expect(game.stack.objects).toHaveLength(1);
    const trigger = game.stack.objects[0];
    expect(trigger instanceof StackAbility && trigger.source.id).toBe(mountain.id);
    expect(trigger.controller.id).toBe(controller.id);
    expect(game.pendingResolutionChoice).toBeNull();

    // CR 603.3d, 608.2d: Eligibility is determined when the ability resolves.
    tap(first, second, unchosen, otherColour, otherController);
    opponent.manaPool[ManaColour.G] = 8;
    controller.manaPool[ManaColour.R] = 8;
    passPriorityRound();

    const choice = game.pendingResolutionChoice;
    expect(choice).toMatchObject({ player: opponent, minCount: 0, count: 3 });
    expect(choice.options).toEqual([first, second, unchosen]);
    choice.submit(opponent, [first, first]);
    choice.submit(opponent, [untapped]);
    choice.submit(controller, [first]);
    expect(game.pendingResolutionChoice).toBe(choice);
    choice.submit(opponent, [first, second]);

    const payment = game.pendingManaPaymentChoice;
    expect(payment).toMatchObject({ player: opponent, cost: "{8}" });
    expect([first.tapped, second.tapped]).toEqual([true, true]);
    payment.submit(opponent, ManaPaymentDecision.Pay);
    expect([first.tapped, second.tapped, unchosen.tapped, otherColour.tapped, otherController.tapped])
        .toEqual([false, false, true, true, true]);
    expect(opponent.manaPool[ManaColour.G]).toBe(0);
    expect(controller.manaPool[ManaColour.R]).toBe(8);
});

test.each(["choosing none", "declining payment", "an unaffordable selection"] as const)(
    "Magnetic Mountain leaves the creatures tapped after %s", action => {
        permanent("Magnetic Mountain", controller);
        const first = permanent("Flying Men");
        const second = permanent("Giant Tortoise");
        tap(first, second);
        event(new GameEvent_GoToNextTurn());
        event(new GameEvent_GoToStep(StepIndex.Upkeep));
        const mana = action === "an unaffordable selection" ? 4 : 8;
        opponent.manaPool[ManaColour.B] = mana;
        passPriorityRound();

        const decision = game.currentDecision(opponent);
        if (decision?.kind !== DecisionKind.Cards) throw new Error("Expected a choice of creatures.");
        expect(decision.min).toBe(0);
        expect(game.submitDecision(opponent, decision.id, action === "choosing none" ? [] : [0, 1])).toBe(true);
        if (action === "declining payment")
            game.pendingManaPaymentChoice.submit(opponent, ManaPaymentDecision.Decline);
        expect(game.hasPendingPlayerInput).toBe(false);
        expect(game.stack.objects).toHaveLength(0);
        expect([first.tapped, second.tapped]).toEqual([true, true]);
        expect(opponent.manaPool[ManaColour.B]).toBe(mana);
    },
);
