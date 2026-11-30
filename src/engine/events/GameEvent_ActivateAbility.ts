import type { ManaAmount } from "@engine/mana";
import { Ability } from "@engine/abilities";
import playerActionManager,{ type ActionTarget } from "@engine/actions/PlayerActionManager";
import { Permanent } from "@engine/GameObject";
import { GameEvent,GameEventType } from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import Player from "@engine/Player";
import { type RecordRulesEvent,RulesEventType } from "./RulesEvent";

export enum AbilityActivationTiming {
    Normal,
    InstructedDuringResolution,
}

export class GameEvent_ActivateAbility extends GameEvent {
    type = GameEventType.ActivateAbility;

    player: Player;
    permanent: Permanent;
    ability: Ability;
    readonly targets: readonly ActionTarget[];

    constructor(player: Player, permanent: Permanent, ability: Ability, targets: readonly ActionTarget[] = [],
        private readonly timing = AbilityActivationTiming.Normal, private readonly spend?: ManaAmount) {
        super();

        this.player = player;
        this.permanent = permanent;
        this.ability = ability;
        this.targets = [...targets];

        // TODO: Log ability label
        this.label = `Player ${player.id} activated ability of ${permanent.logName} (TODO)`;
    }

    perform(record: RecordRulesEvent): boolean {
        // 605.3a and 608.2c: An effect can instruct a player to activate a mana ability during resolution.
        const instructed = this.timing === AbilityActivationTiming.InstructedDuringResolution
            && !!this.effect && game.stack.isResolving && !game.hasPendingPlayerInput;
        const allowManaWithoutPriority = instructed || playerActionManager.isPayingManaCost(this.player);
        if (!this.permanent.canActivate(this.ability, this.player, allowManaWithoutPriority))
            return false;

        if (this.spend && (!this.ability.def.isManaAbility || !playerActionManager.isPayingManaCost(this.player)))
            return false;

        const targeter = this.ability.targeter;
        if (targeter ? !targeter.validateTargets(this.targets) : this.targets.length > 0)
            return false;

        if (!this.ability.payActivationCost(undefined, this.spend))
            return false;

        if (game.priorityPlayer === this.player)
            game.notePriorityAction();

        // 602.2b, 601.2i: The ability becomes activated once all costs have been paid.
        record({ type: RulesEventType.AbilityActivated, ability: this.ability, player: this.player });

        // 605.3b
        if (this.ability.def.isManaAbility) {
            this.ability.resolveActivation();
            return true;
        }

        // Add ability to stack
        game.stack.abilityActivated(this.player, this.ability, this.targets);

        return true;
    }
}
