import Game,{ game } from "@engine/Game";
import { SubjectKind } from "@engine/PlayerObservation";
import { ZoneKind } from "@engine/Zone";
import { CoinSide } from "@engine/events/GameEvent_CoinFlipped";
import { GameRecordType } from "@engine/events/GameRecord";
import { FOREST,MOUNTAIN } from "@engine/tests/testData";
import type UIRoot from "@ui/UIRoot";
import { CommandKind,type GameSnapshot } from "./protocol";
import { RemoteBoardSource } from "./remoteBoardSource";

function makeGame() {
    Game.init();
    game.addPlayer(Array(18).fill(FOREST), "Alice");
    game.addPlayer(Array(18).fill(MOUNTAIN), "Bob");
    game.startGame({ mulligans: true, allowAutoSkip: false });
}

function frame(seat: number | null): GameSnapshot {
    return { context: "test", depth: 0, roundNumber: game.roundNumber, view: game.observe(seat, true),
        decision: seat === null ? undefined : game.currentDecision(seat), chat: [] };
}

function animatedBoard() {
    return {
        zoneAnimation: vi.fn(),
        refreshBoardPiles: vi.fn(),
        closeBoardTargeting: vi.fn(),
        syncProjectedCard: vi.fn(),
        animations: { enqueue: vi.fn(), enqueueOpeningDraw: vi.fn() },
    };
}

test("the shared board can lay out concealed hands without identities and route the viewer's decision", () => {
    makeGame();
    const snapshot = frame(1);
    const send = vi.fn(async () => true);
    const board = new RemoteBoardSource(snapshot, send);
    const root = animatedBoard();
    board.update(snapshot, root as unknown as UIRoot);
    expect(board.viewer().name).toBe("Bob");
    expect(board.players[0].library.objects.length).toBe(11);
    expect(board.players[0].library.getTopCard()).toBeUndefined();
    expect(board.players[0].hand.objects).toHaveLength(7);
    expect(board.players[0].hand.objects.every(card => card.id < 0 && !board.canSee(card, card.zone.kind))).toBe(true);
    expect(board.viewer().hand.objects.map(card => card.displayName)).toEqual(Array(7).fill("Mountain"));
    expect(root.animations.enqueueOpeningDraw).toHaveBeenCalledTimes(14);
    const id = snapshot.decision.id;
    expect(board.submitDecision(0, id, 0)).toBe(false);
    expect(board.submitDecision(1, id, 0)).toBe(true);
    expect(board.submitDecision(1, id, 0)).toBe(false);
    expect(send).toHaveBeenCalledExactlyOnceWith({ kind: CommandKind.Decide, context: "test", id, answer: 0 });
});

test("repeated snapshots keep stable card views and play each fresh animation cue only once", () => {
    makeGame();
    const snapshot = frame(0);
    const cue = { type: GameRecordType.CoinFlipped as const, player: 0,
        sourceName: "Test", called: CoinSide.Heads, result: CoinSide.Tails };
    const board = new RemoteBoardSource(snapshot, async () => true);
    const root = animatedBoard();
    const observe = vi.fn();
    board.events.records.on(GameRecordType.CoinFlipped, observe);
    board.update({ ...snapshot, cues: [{ id: 1, cues: [cue] }] }, root as unknown as UIRoot);
    const firstCard = board.players[0].hand.objects[0];
    const update = { ...snapshot, cues: [{ id: 1, cues: [cue] }, { id: 2, cues: [cue] }] };
    board.update(update, root as unknown as UIRoot);
    board.update(update, root as unknown as UIRoot);
    expect(board.players[0].hand.objects[0]).toBe(firstCard);
    expect(root.animations.enqueueOpeningDraw).toHaveBeenCalledTimes(14);
    expect(observe).toHaveBeenCalledExactlyOnceWith({ ...cue, player: board.players[0] });
});

test("joining midgame links stack targets and preserves them when a snapshot updates", () => {
    makeGame();
    const snapshot = frame(0);
    const source = snapshot.view.players[0].hand[0];
    const spell = { ...source, id: 100, zone: ZoneKind.Stack, targets: [{ kind: SubjectKind.Object, id: 101 }] };
    const ability = { id: 101, source: source.id, sourceCard: source, name: source.name, controller: 0, rules: "Test ability",
        zone: ZoneKind.Stack, targets: [{ kind: SubjectKind.Player, id: 1 }] };
    const view = { ...snapshot.view, stack: [ability, spell], resolving: spell };
    const board = new RemoteBoardSource(snapshot, async () => true);
    const root = animatedBoard() as unknown as UIRoot;
    board.update({ ...snapshot, view }, root);
    const [first, second] = board.stack.objects;
    expect(board.stack.resolvingObject).toBe(second);
    expect(second.targets).toEqual([first]);
    expect(first.targets).toEqual([board.players[1]]);
    view.stack = [{ ...ability, targets: [{ kind: SubjectKind.Player, id: 0 }] }, spell];
    board.update({ ...snapshot, view }, root);
    expect(board.stack.objects[0]).toBe(first);
    expect(first.targets).toEqual([board.players[0]]);
});
