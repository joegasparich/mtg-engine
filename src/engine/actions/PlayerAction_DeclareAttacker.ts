import gameEventManager from "@engine/events/GameEventManager";
import { PlayerAction } from "@engine/actions/PlayerAction";
import { ActionTarget } from "@engine/actions/PlayerActionManager";
import type { Permanent } from "@engine/GameObject";
import { CombatManager } from "@engine/CombatManager";
import { game } from "@engine/Game";
import Player from "@engine/Player";
import { StepIndex } from "@engine/Step";

export class PlayerAction_DeclareAttacker extends PlayerAction<Permanent> {
    label() {
        return `Declare ${this.object.name} as an attacker`;
    }

    perform(player: Player, _targets?: ActionTarget[]) {
        const defender = CombatManager.defendingPlayer;
        if (!defender || !this.canEdit(player) || !CombatManager.canAttack(this.object, defender))
            return;

        gameEventManager.revision++;
        CombatManager.attackingCreatures.set(this.object, defender);
    }

    withdraw(player: Player): boolean {
        if (!this.canEdit(player) || !CombatManager.removeFromCombat(this.object)) return false;
        gameEventManager.revision++;
        return true;
    }

    private canEdit(player: Player) {
        return !game.hasPendingPlayerInput && game.currentStepIndex === StepIndex.DeclareAttackers
            && player === game.declarationPlayer && player === this.object.controller;
    }
}
