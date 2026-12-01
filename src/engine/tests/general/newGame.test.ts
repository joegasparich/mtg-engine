import Game,{ game } from "@engine/Game";
import { GameEvent_GoToStep,GameLossReason } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import { StepIndex } from "@engine/Step";
import { BASIC_DECK,FOREST,GRIZZLY_BEARS } from "@engine/tests/testData";
import { cardData } from "~/index";

test("should start game and add player", () => {
    Game.init();
    const player = game.addPlayer(BASIC_DECK);

    expect(game);

    game.startGame();

    expect(game.currentStepIndex).toBe(StepIndex.Untap);
    expect(game.turnNumber).toBe(0);

    // Check player added
    expect(player);
    expect(game.players.length).toBe(1);
    expect(game.players[0]).toBe(player);
    expect(game.currentTurnPlayerID).toBe(0);
    expect(game.currentTurnPlayer()).toBe(player);
    expect(game.activePlayer()).toBe(null); // No priority in untap
});

test("should add two players", () => {
    Game.init();
    const playerOne = game.addPlayer(BASIC_DECK);
    const playerTwo = game.addPlayer(BASIC_DECK);

    game.startGame();

    // Check both players were added
    expect(playerOne);
    expect(playerTwo);
    expect(game.players.length).toBe(2);
    expect(game.players[0]).toBe(playerOne);
    expect(game.players[1]).toBe(playerTwo);
});

test("should load deck", () => {
    Game.init();
    const deck: number[] = [FOREST];
    let player = game.addPlayer(deck);

    // Check player library loaded
    expect(player.library.objects.length).toBe(1);
    expect(player.library.objects[0].def).toBe(cardData[FOREST]);

    const deckTwo: number[] = [FOREST, GRIZZLY_BEARS, FOREST];
    player = game.addPlayer(deckTwo);

    // Check multiple cards loaded
    expect(player.library.objects.length).toBe(3);
    expect(player.library.objects[0].def).toBe(cardData[FOREST]);
    expect(player.library.objects[1].def).toBe(cardData[GRIZZLY_BEARS]);
    expect(player.library.objects[2].def).toBe(cardData[FOREST]);
});

const SEVEN_FORESTS = [FOREST, FOREST, FOREST, FOREST, FOREST, FOREST, FOREST];
test("a short opening draw loses at the first priority check, while drawing exactly seven is safe", () => {
    Game.init();
    const short = game.addPlayer([FOREST]);
    const full = game.addPlayer(SEVEN_FORESTS);
    game.startGame();
    expect(game.players.map(player => player.hand.objects.length)).toEqual([1, 7]);
    expect(game.isOver).toBe(false);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
    expect(short.lossReason).toBe(GameLossReason.EmptyLibrary);
    expect(full.lossReason).toBeUndefined();
});

test("should draw 7 cards", async () => {
    Game.init();
    const player = game.addPlayer(SEVEN_FORESTS);

    await game.startGame();

    // Check we drew exactly seven cards
    expect(player.hand.objects.length).toBe(7);
    expect(player.library.objects.length).toBe(0);
});
