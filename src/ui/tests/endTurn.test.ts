import { PlayerActions } from "@engine/actions";
import { GameEvent_Advance,GameEvent_GoToStep } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import { StepIndex } from "@engine/Step";
import { addTestCard,ANCESTRAL_RECALL,FOREST,GRIZZLY_BEARS,startTestGame,stockLibrary } from "@engine/tests/testData";
import { advanceGame,canRequestEndTurn,continueEndTurn,requestEndTurn,setHumanPlayer } from "@ui/playerInput";
import { cardData } from "~/index";

beforeEach(() => Game.init());

test("End Turn passes through combat and lets the opponent cast an instant in the end step", () => {
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
    startTestGame({ allowAutoSkip: true });
    game.infiniteMana = true;
    const recall = addTestCard(cardData[ANCESTRAL_RECALL], opponent, opponent.hand);
    stockLibrary(opponent, 4);
    expect(game.currentStepIndex).toBe(StepIndex.Main);
    requestEndTurn();

    // In hotseat play the viewer switches to the opponent when they get priority.
    for (const step of [StepIndex.Main, StepIndex.BeginningOfCombat, StepIndex.DeclareAttackers,
        StepIndex.EndOfCombat, StepIndex.SecondMain, StepIndex.End]) {
        continueEndTurn();
        expect(game.currentStepIndex).toBe(step);
        expect(game.priorityPlayer).toBe(opponent);
        expect(canRequestEndTurn()).toBe(false);
        if (step !== StepIndex.End) gameEventManager.addEvent(new GameEvent_Advance(opponent));
    }
    new PlayerActions.PlayCard(recall).perform(opponent);
    continueEndTurn();
    expect(game.pendingTargeter?.source).toBe(recall);
    game.pendingTargeter.onTargeted([opponent]);
    expect(opponent.hand.objects).toHaveLength(3);
    expect(opponent.life).toBe(20);
    continueEndTurn();
    expect(game.turnNumber).toBe(1);
    expect(game.currentTurnPlayer()).toBe(opponent);
    continueEndTurn();
    expect(game.currentStepIndex).toBe(StepIndex.Main);
    expect(game.priorityPlayer).toBe(opponent);
});

test("End Turn waits for cleanup discards and expires before an extra turn for the same player", () => {
    const player = game.addPlayer([]);
    game.addPlayer([]);
    setHumanPlayer(player);
    startTestGame({ allowAutoSkip: true });
    for (let i = 0; i < 8; i++) addTestCard(cardData[FOREST], player, player.hand);
    stockLibrary(player);
    game.addExtraTurn(player);
    requestEndTurn();
    continueEndTurn();
    continueEndTurn();
    const discard = game.pendingResolutionChoice;
    expect(discard?.sourceName).toBe("Cleanup");
    continueEndTurn();
    expect(game.pendingResolutionChoice).toBe(discard);
    discard.submit(player, [player.hand.objects[0]]);
    continueEndTurn();
    expect(game.turnNumber).toBe(1);
    expect(game.currentTurnPlayer()).toBe(player);
    expect(game.currentStepIndex).toBe(StepIndex.Main);
});

test("End Turn waits for the player to confirm a required attack", () => {
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const juggernaut = addTestCard(cardData.find(card => card.name === "Juggernaut"), player, player.battlefield);
    startTestGame({ allowAutoSkip: true });
    stockLibrary(opponent);
    requestEndTurn();
    continueEndTurn();
    expect(game.declarationPlayer).toBe(player);
    expect(canRequestEndTurn()).toBe(false);
    new PlayerActions.DeclareAttacker(juggernaut).perform(player, [opponent]);
    continueEndTurn();
    expect(game.declarationPlayer).toBe(player);
    expect(canRequestEndTurn()).toBe(false);
    requestEndTurn();
    expect(game.declarationPlayer).toBe(player);
    advanceGame();
    expect(opponent.life).toBe(15);
    continueEndTurn();
    continueEndTurn();
    expect(game.currentTurnPlayer()).toBe(opponent);
});

test("End is available before attacks, hides for declared combat, and returns in second main", () => {
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const bears = addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
    startTestGame();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    expect(canRequestEndTurn()).toBe(true);
    const attack = new PlayerActions.DeclareAttacker(bears);
    attack.perform(player, [opponent]);
    expect(canRequestEndTurn()).toBe(false);
    attack.withdraw(player);
    expect(canRequestEndTurn()).toBe(true);
    attack.perform(player, [opponent]);
    advanceGame();
    expect(game.priorityPlayer).toBe(player);
    expect(canRequestEndTurn()).toBe(false);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.EndOfCombat));
    expect(canRequestEndTurn()).toBe(false);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.SecondMain));
    expect(canRequestEndTurn()).toBe(true);
});
