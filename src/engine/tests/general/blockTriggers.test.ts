import { PlayerActions } from "@engine/actions";
import { CombatManager } from "@engine/CombatManager";
import { GameEvent_Advance,GameEvent_GoToStep } from "@engine/events";
import { GameEvent_BecomeBlocked } from "@engine/events/GameEvent_BecomeBlocked";
import gameEventManager from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import { StepIndex } from "@engine/Step";
import { addTestCard,GRIZZLY_BEARS,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import { cardData } from "~/index";

test("a blocks trigger occurs once on declaration and again only after the creature has stopped blocking", () => {
    Game.init();
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const definition = cardData[GRIZZLY_BEARS];
    const attackers = Array.from({ length: 3 }, () => addTestCard(definition, player, player.battlefield));
    const blocker = addTestCard({
        ...definition,
        abilities: [
            { parts: { AbilityPart_BlockAdditionalCreatures: { count: 1 } } },
            { parts: { AbilityPart_Trigger_Blocks: {} } },
        ],
    }, opponent, opponent.battlefield);
    startMainPhase();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    for (const attacker of attackers)
        new PlayerActions.DeclareAttacker(attacker).perform(player, [opponent]);
    gameEventManager.addEvent(new GameEvent_Advance(player));
    passPriorityRound();
    for (const attacker of attackers.slice(0, 2))
        new PlayerActions.DeclareBlocker(blocker).perform(opponent, [attacker]);

    expect(game.stack.objects).toHaveLength(0);
    gameEventManager.addEvent(new GameEvent_Advance(opponent));
    expect(CombatManager.isBlocking(blocker)).toBe(true);
    expect(game.stack.objects).toMatchObject([{ source: blocker }]);
    passPriorityRound();

    // An effect can make the blocker block a different attacker without triggering again.
    gameEventManager.addEvent(new GameEvent_BecomeBlocked(attackers[2], blocker));
    expect([...CombatManager.blockRelationships()]).toContainEqual([blocker, attackers[2]]);
    expect(game.stack.objects).toHaveLength(0);

    CombatManager.removeFromCombat(blocker);
    gameEventManager.addEvent(new GameEvent_BecomeBlocked(attackers[2], blocker));
    expect(game.stack.objects).toMatchObject([{ source: blocker }]);
});
