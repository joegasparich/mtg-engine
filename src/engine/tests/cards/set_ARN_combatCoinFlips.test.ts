import { PlayerActions } from "@engine/actions";
import { CombatManager } from "@engine/CombatManager";
import { GameEvent_Advance,GameEvent_Cleanup,GameEvent_GoToStep,GameEvent_UntapCard } from "@engine/events";
import { GameEvent_DeclareBlocker } from "@engine/events/GameEvent_CardInteractionChecks";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import Game,{ game } from "@engine/Game";
import type { Permanent } from "@engine/GameObject";
import type Player from "@engine/Player";
import { StepIndex } from "@engine/Step";
import { addTestCard,moveTestCard,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import { cardData } from "~/index";
import { vi } from "vitest";

let player: Player;
let opponent: Player;

function permanent(name: string, controller = player) {
    return addTestCard(cardData.find(card => card.name === name), controller, controller.battlefield);
}

function attack(...attackers: Permanent[]) {
    startMainPhase();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    for (const attacker of attackers)
        new PlayerActions.DeclareAttacker(attacker).perform(player, [opponent]);
    gameEventManager.addEvent(new GameEvent_Advance(player));
}

function block(attacker: Permanent, ...blockers: Permanent[]) {
    passPriorityRound();
    for (const blocker of blockers)
        new PlayerActions.DeclareBlocker(blocker).perform(opponent, [attacker]);
    gameEventManager.addEvent(new GameEvent_Advance(opponent));
}

function flip(chooser: Player, won: boolean) {
    passPriorityRound();
    const choice = game.pendingOptionChoice;
    expect(choice?.player).toBe(chooser);
    const rand = vi.spyOn(Math, "random").mockReturnValue(won ? 0 : 0.5);
    try {
        choice.submit(chooser, 0);
    } finally {
        rand.mockRestore();
    }
}

beforeEach(() => {
    Game.init();
    player = game.addPlayer([]);
    opponent = game.addPlayer([]);
});

test.each([true, false])("Mijae Djinn keeps attacking only when it wins its flip (%s)", won => {
    const djinn = permanent("Mijae Djinn");
    attack(djinn);

    expect(game.stack.objects).toMatchObject([{ source: djinn }]);
    expect(CombatManager.isAttacking(djinn)).toBe(true);
    // A lost flip must tap the Djinn even if it untapped after declaring the attack.
    gameEventManager.addEvent(new GameEvent_UntapCard(djinn));
    expect(djinn.tapped).toBe(false);
    flip(player, won);

    expect(CombatManager.isAttacking(djinn)).toBe(won);
    expect(djinn.tapped).toBe(!won);
    expect(gameEventManager.records.thisTurn(GameRecordType.Attacks)).toMatchObject([{ attacker: djinn }]);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.EndOfCombat));
    expect(opponent.life).toBe(won ? 14 : 20);
});

test.each([true, false])("Ydwen Efreet keeps blocking only when it wins its flip (%s)", won => {
    const attacker = permanent("Grizzly Bears");
    const efreet = permanent("Ydwen Efreet", opponent);
    attack(attacker);
    block(attacker, efreet);

    expect(game.stack.objects).toMatchObject([{ source: efreet }]);
    expect(CombatManager.isBlocked(attacker)).toBe(true);
    flip(opponent, won);

    expect(CombatManager.isBlocking(efreet)).toBe(won);
    expect(CombatManager.isUnblocked(attacker)).toBe(!won);
    const canDeclareEfreet = () => gameEventManager.checkEvent(new GameEvent_DeclareBlocker(efreet, attacker));
    expect(canDeclareEfreet()).toBe(won);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.EndOfCombat));
    expect(opponent.life).toBe(won ? 20 : 18);
    gameEventManager.addEvent(new GameEvent_Cleanup(player));
    expect(canDeclareEfreet()).toBe(true);
});

test("Ydwen Efreet leaves its attacker blocked if another blocker left combat before the lost flip", () => {
    const attacker = permanent("Grizzly Bears");
    const efreet = permanent("Ydwen Efreet", opponent);
    const other = permanent("Grizzly Bears", opponent);
    attack(attacker);
    block(attacker, efreet, other);
    moveTestCard(other, opponent.hand);
    expect([...CombatManager.blockRelationships()]).toEqual([[efreet, attacker]]);

    flip(opponent, false);

    expect([...CombatManager.blockRelationships()]).toEqual([]);
    expect(CombatManager.isBlocked(attacker)).toBe(true);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.EndOfCombat));
    expect(opponent.life).toBe(20);
});
