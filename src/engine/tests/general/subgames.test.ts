import Game,{ game } from "@engine/Game";
import { GameRecordType } from "@engine/events/GameRecord";
import gameEventManager from "@engine/events/GameEventManager";
import { GameEvent_LoseGame,GameLossReason } from "@engine/events/GameEvent_LoseGame";
import type { Subgame } from "@engine/subgame";
import { FOREST,MOUNTAIN } from "../testData";

// Each browser board has its own module instances. Use the same isolation for headless games.
async function openChild(request: Subgame) {
    vi.resetModules();
    const { default: ChildGame } = await import("@engine/Game");
    const { startSubgame } = await import("@engine/subgame");
    ChildGame.init();
    const { game: child } = await import("@engine/Game");
    for (const { name, deck } of request.players) child.addPlayer(deck, name);
    startSubgame(child, request, { allowAutoSkip: false, mulligans: true }, winner => request.finish(winner));
    const chooser = child.currentDecision();
    expect(chooser.chooser).toBe(request.startingSeatChooser);
    expect(child.submitDecision(chooser.chooser, chooser.id, 0)).toBe(true);
    await Promise.resolve();
    for (const player of child.players) {
        const keep = child.currentDecision(player);
        if (keep) child.submitDecision(player, keep.id, 0);
    }
    return child;
}

test("nested games have fresh seats, hands and life, and return cards from every zone to the parent", async () => {
    Game.init();
    const first = game.addPlayer(Array(16).fill(FOREST));
    const departed = game.addPlayer([]);
    const last = game.addPlayer(Array(16).fill(MOUNTAIN));
    gameEventManager.addEvent(new GameEvent_LoseGame(departed, GameLossReason.Effect));
    first.life = 6;
    const original = first.library.objects.slice();
    const returned = vi.fn();
    game.playSubgame(returned);
    expect(game.pendingSubgame.players.map(({ parentSeat }) => parentSeat)).toEqual([0, 2]);
    expect(gameEventManager.records.thisTurn(GameRecordType.ObjectLeftGame).map(record => record.object))
        .toEqual(expect.arrayContaining(original));
    const child = await openChild(game.pendingSubgame);
    expect(child.players.map(player => [player.name, player.life, player.hand.objects.length])).toEqual([
        [first.name, 20, 7], [last.name, 20, 7],
    ]);
    const nestedResult = vi.fn();
    child.playSubgame(nestedResult);
    const nested = await openChild(child.pendingSubgame);
    expect(nested.players[0].library.objects).toHaveLength(2);
    nested.players[0].life = 0;
    const { GameEvent_GoToStep,GameEvent_ChangeCardZone } = await import("@engine/events");
    const { StepIndex } = await import("@engine/Step");
    const nestedEvents = (await import("@engine/events/GameEventManager")).default;
    nestedEvents.addEvent(new GameEvent_ChangeCardZone(nested.players[1].hand.objects[0], nested.exile));
    nestedEvents.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
    await Promise.resolve();
    expect(nestedResult).toHaveBeenCalledExactlyOnceWith([child.players[0]]);
    expect(child.players[1].library.objects).toHaveLength(9);
    expect(game.pendingSubgame).toBeDefined();
    expect(returned).not.toHaveBeenCalled();
    expect(child.currentDecision()).not.toBeNull();
    child.players[1].life = 0;
    child.advance(null);
    child.checkState();
    await Promise.resolve();
    expect(returned).toHaveBeenCalledExactlyOnceWith([last]);
    expect(first.life).toBe(6);
    expect(new Set(first.library.objects.map(object => object.card))).toEqual(new Set(original.map(object => object.card)));
    expect(original.every(object => object.retired)).toBe(true);
    const restored = gameEventManager.records.thisTurn(GameRecordType.ZoneChanged)
        .filter(record => record.newZone === first.library).map(record => record.newObject.card);
    expect(new Set(restored)).toEqual(new Set(original.map(object => object.card)));
});

test("a short opening draw makes both subgame players lose at the first upkeep", async () => {
    Game.init();
    game.addPlayer(Array(6).fill(FOREST));
    game.addPlayer(Array(5).fill(MOUNTAIN));
    const result = vi.fn();
    game.playSubgame(result);
    const child = await openChild(game.pendingSubgame);
    expect(child.players.map(player => player.hand.objects.length)).toEqual([6, 5]);
    expect(result).not.toHaveBeenCalled();
    child.advance(null);
    child.checkState();
    await Promise.resolve();
    expect(child.isOver).toBe(true);
    expect(result).toHaveBeenCalledExactlyOnceWith(game.players);
});
