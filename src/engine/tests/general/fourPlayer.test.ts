import Game,{ game } from "@engine/Game";
import { CombatManager } from "@engine/CombatManager";
import { GameEvent_ChangeCardZone,GameEvent_LoseGame,GameLossReason } from "@engine/events";
import { CardChoiceVisibility,OptionalDecision } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { StackAbility } from "@engine/GameObject";
import type Player from "@engine/Player";
import { ActionKind,DecisionKind } from "@engine/PlayerDecision";
import { StepIndex } from "@engine/Step";
import { addTestCard,BASIC_DECK,passPriorityRound } from "@engine/tests/testData";
import { cardData } from "~/index";

function table() {
    Game.init();
    return Array.from({ length: 4 }, () => game.addPlayer(BASIC_DECK));
}

const def = (name: string) => cardData.find(card => card.name === name);
function act(player: Player, kind: ActionKind, source?: number, target?: number) {
    const decision = game.currentDecision(player);
    if (decision?.kind !== DecisionKind.Actions) throw new Error("Expected an action decision");
    const option = decision.options.findIndex(action => action.kind === kind && action.source === source && action.target === target);
    expect(option).toBeGreaterThanOrEqual(0);
    expect(game.submitDecision(player, decision.id, option)).toBe(true);
}

test("four private opening hands, free first mulligan, and a draw for the starting seat", () => {
    const seats = table();
    game.startGame({ allowAutoSkip: false, mulligans: true, startingSeat: 2 });
    const human = seats[0];
    const first = seats.map(seat => game.currentDecision(seat));
    expect(new Set(first.map(choice => choice.id)).size).toBe(4);
    for (const seat of seats.slice(1)) expect(game.submitDecision(seat, first[seat.id].id, 0)).toBe(true);
    for (const count of [7, 6]) {
        game.pendingOptionalChoice.submit(human, OptionalDecision.Accept);
        expect(game.pendingOptionalChoice.declineLabel).toBe(`Keep ${count}`);
    }
    game.pendingOptionalChoice.submit(human, OptionalDecision.Decline);
    game.pendingResolutionChoice.submit(human, [human.hand.objects[0]]);
    game.goToStep(StepIndex.Draw);
    expect(seats.map(seat => seat.hand.objects.length)).toEqual([6, 7, 8, 7]);
    for (const viewer of seats) {
        expect(game.observe(viewer).players.filter(seat => seat.hand).map(seat => seat.id)).toEqual([viewer.id]);
        expect(game.observe(viewer).players.map(seat => seat.handSize)).toEqual([6, 7, 8, 7]);
    }
});

test("four seats split attacks, declare blocks in order, and play through elimination to a winner", () => {
    const [active, first, second, fourth] = table();
    const bear = def("Grizzly Bears");
    const attackers = [1, 2].map(() => addTestCard(bear, active, active.battlefield));
    const blocker = addTestCard(bear, first, first.battlefield);
    game.startGame();
    game.goToStep(StepIndex.DeclareAttackers);
    const declaration = game.currentDecision(active);
    if (declaration.kind !== DecisionKind.Actions) throw new Error("Expected attacker declaration");
    const attack = (source: number, target: number) => declaration.options.findIndex(option =>
        option.kind === ActionKind.Attack && option.source === source && option.target === target);
    expect(game.submitDecision(active, declaration.id, { combat: [attack(attackers[0].id, second.id), attack(attackers[0].id, first.id)] })).toBe(false);
    expect(CombatManager.attackingCreatures.size).toBe(0);
    expect(game.submitDecision(active, declaration.id, { combat: [attack(attackers[0].id, second.id), attack(attackers[1].id, first.id)] })).toBe(true);
    expect([...CombatManager.attackingCreatures.values()]).toEqual([second, first]);
    passPriorityRound();
    expect(game.declarationPlayer).toBe(first);
    expect(CombatManager.canBlockAttacker(blocker, attackers[0])).toBe(false);
    act(first, ActionKind.Block, blocker.id, attackers[1].id);
    act(first, ActionKind.Confirm);
    expect(game.priorityPlayer).toBeNull();
    expect(game.declarationPlayer).toBe(second);
    act(second, ActionKind.Confirm);
    const bolt = addTestCard(def("Lightning Bolt"), fourth, fourth.hand);
    game.infiniteMana = true;
    for (const seat of [active, first, second]) act(seat, ActionKind.Pass);
    act(fourth, ActionKind.Play, bolt.id);
    const target = game.currentDecision(fourth);
    if (target?.kind !== DecisionKind.Targets) throw new Error("Expected Bolt targets");
    expect(game.submitDecision(fourth, target.id, [target.options.findIndex(option => option.label === `Player ${first.id}`)])).toBe(true);
    first.life = 3;
    for (const seat of [fourth, active, first]) act(seat, ActionKind.Pass);
    expect(game.stack.objects).toHaveLength(1);
    act(second, ActionKind.Pass);
    expect(game.isOver).toBe(false);
    expect(game.remainingPlayers).toEqual([active, second, fourth]);
    expect(game.currentDecision(first)).toBeNull();
    expect(blocker.retired).toBe(true);
    second.life = 2;
    passPriorityRound();
    expect(game.remainingPlayers).toEqual([active, fourth]);
    expect(fourth.life).toBe(20);
    const finalPermanent = addTestCard(def("Forest"), active, active.battlefield);
    const survivorPermanent = addTestCard(bear, fourth, fourth.battlefield);
    const borrowed = ["Grizzly Bears", "Air Elemental"].map(name => addTestCard(def(name), fourth, fourth.graveyard));
    for (const card of borrowed)
        gameEventManager.addEvent(new GameEvent_ChangeCardZone(card, active.battlefield, { controller: active }));
    const boardOnLoss = vi.fn(() => active.battlefield.objects.map(card => card.id));
    gameEventManager.records.on(GameRecordType.PlayerLost, boardOnLoss);
    gameEventManager.addEvent(new GameEvent_LoseGame(active, GameLossReason.Effect));
    expect(game.isOver).toBe(true);
    expect(game.remainingPlayers).toEqual([fourth]);
    expect(boardOnLoss.mock.results[0].value).toEqual([]);
    expect(active.zones.every(zone => !zone.objects.length)).toBe(true);
    expect(survivorPermanent.retired).toBe(false);
    expect(game.exile.objects.map(card => card.card)).toEqual(expect.arrayContaining(borrowed.map(card => card.card)));
    expect(gameEventManager.records.thisTurn(GameRecordType.ObjectLeftGame).map(record => record.object)).toContain(finalPermanent);
});

test("active player leaves during their turn, control reverts and extra turns skip departed seats", () => {
    const [active, next, owner, last] = table();
    game.startGame();
    game.goToStep(StepIndex.Main);
    const stolen = addTestCard(def("Grizzly Bears"), owner, owner.battlefield);
    const aura = addTestCard(def("Control Magic"), active, active.hand);
    expect(game.stack.spellCast(active, aura, [stolen])).toBe(true);
    passPriorityRound();
    expect(stolen.controller).toBe(active);
    const borrowed = addTestCard(def("Air Elemental"), last, last.graveyard);
    const reanimate = new GameEvent_ChangeCardZone(borrowed, active.battlefield, { controller: active });
    gameEventManager.addEvent(reanimate);
    const owned = addTestCard(def("Lightning Bolt"), active, active.hand);
    expect(game.stack.spellCast(active, owned, [last])).toBe(true);
    game.addExtraTurn(active);
    gameEventManager.addEvent(new GameEvent_LoseGame(active, GameLossReason.Effect));
    expect(game.stack.objects).toHaveLength(0);
    expect(active.zones.every(zone => !zone.objects.length)).toBe(true);
    expect(stolen.controller).toBe(owner);
    expect(game.exile.objects.map(card => card.card)).toContain(borrowed.card);
    expect(game.currentTurnPlayer()).toBeNull();
    expect(game.priorityPlayer).toBe(next);
    game.goToStep(StepIndex.End);
    expect(game.currentTurnPlayer()).toBeNull();
    expect(game.priorityPlayer).toBe(next);
    game.goToStep(StepIndex.Untap);
    expect(game.currentTurnPlayer()).toBe(next);
    for (const player of [next, owner, last]) player.life = 0;
    game.goToStep(StepIndex.Upkeep);
    expect(game.isOver).toBe(true);
    expect(game.remainingPlayers).toEqual([]);
});

test("simultaneous upkeep triggers use active-player-first order and each controller orders their own", () => {
    const seats = table();
    const watchers = [1, 3, 0, 2, 2].map((seat, index) => addTestCard({
        ...def("Grizzly Bears"), name: `Watcher ${index}`,
        abilities: [{ parts: { AbilityPart_Trigger_StepStart: { step: "Upkeep" } } }],
    }, seats[seat], seats[seat].battlefield));
    game.startGame({ allowAutoSkip: false, startingSeat: 2 });
    game.goToStep(StepIndex.Upkeep);
    const choice = game.pendingOptionChoice;
    expect(choice.player).toBe(seats[2]);
    choice.submit(seats[2], 1);
    expect(game.stack.objects.map(trigger => (trigger as StackAbility).source)).toEqual([
        watchers[4], watchers[3], watchers[1], watchers[2], watchers[0],
    ]);
    expect(game.priorityPlayer).toBe(seats[2]);
    expect(gameEventManager.records.thisTurn(GameRecordType.TurnStarted)[0].player).toBe(seats[2]);
});

test("a surviving controller gets a leaves-the-battlefield trigger when the source's owner leaves", () => {
    const [active, owner, controller] = table();
    game.startGame();
    game.goToStep(StepIndex.Main);
    const permanent = addTestCard({
        ...def("Grizzly Bears"),
        abilities: [{ parts: { AbilityPart_Trigger_LeavesBattlefield: {} } }],
    }, owner, owner.battlefield);
    permanent.controller = controller;
    const bolt = addTestCard(def("Lightning Bolt"), active, active.hand);
    expect(game.stack.spellCast(active, bolt, [owner])).toBe(true);
    gameEventManager.addEvent(new GameEvent_LoseGame(owner, GameLossReason.Effect));
    expect(permanent.retired).toBe(true);
    expect(game.stack.objects.at(-1)).toMatchObject({ controller, source: permanent });
    passPriorityRound();
    passPriorityRound();
    expect(owner.life).toBe(20);
    expect(active.graveyard.objects.at(-1).card).toBe(bolt.card);
});

test("a private card choice finishes if all its options leave with a player", () => {
    const [active, departing] = table();
    game.startGame();
    game.goToStep(StepIndex.Main);
    const finish = vi.fn();
    game.requestResolutionChoice({
        player: departing, sourceName: "Discard", prompt: "Choose two cards", count: 2,
        options: [...departing.hand.objects], visibility: CardChoiceVisibility.Private,
    }, finish);
    const stale = game.currentDecision(departing);
    gameEventManager.addEvent(new GameEvent_LoseGame(departing, GameLossReason.Effect));
    expect(finish).toHaveBeenCalledExactlyOnceWith([]);
    expect(game.submitDecision(departing, stale.id, [0, 1])).toBe(false);
    expect(game.decisionPlayer).toBe(active);
});

test("the normal decision loop completes a four-player match after the human seat is eliminated", () => {
    Game.init();
    const seats = [7, 8, 9, 10].map(size => game.addPlayer(Array(size).fill(BASIC_DECK[0])));
    game.startGame({ allowAutoSkip: true, mulligans: true });
    for (let inputs = 0; !game.isOver && inputs < 150; inputs++) {
        const player = game.decisionPlayer;
        expect(player).toBeTruthy();
        expect(player.lossReason).toBeUndefined();
        const decision = game.currentDecision(player);
        let answer: number | number[];
        switch (decision.kind) {
            case DecisionKind.Options:
                answer = decision.options.indexOf("Keep 7");
                break;
            case DecisionKind.Actions:
                answer = decision.options.findIndex(option => [ActionKind.Pass, ActionKind.Advance, ActionKind.Confirm].includes(option.kind));
                break;
            case DecisionKind.Cards:
                answer = decision.options.slice(0, decision.min).map((_, i) => i);
                break;
            default: throw new Error(`Unexpected decision ${decision.kind}`);
        }
        expect(game.submitDecision(player, decision.id, answer)).toBe(true);
    }
    expect(game.isOver).toBe(true);
    expect(game.remainingPlayers).toEqual([seats[3]]);
    expect(seats.slice(0, 3).map(player => player.lossReason)).toEqual(Array(3).fill(GameLossReason.EmptyLibrary));
});
