import { afterSuccess,type ActionResult } from "@engine/ActionResult";
import { type ManaAmount,ManaUtility } from "@engine/mana";
import type { SelectedManaPayment } from "@engine/SelectedManaPayment";
import { type Ability,copyAbilityForResolution } from "@engine/abilities";
import playerActionManager,{ type ActionTarget } from "@engine/actions/PlayerActionManager";
import { type CardObject,Permanent } from "@engine/GameObject";
import gameEventManager,{ GameEvent,GameEventType } from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import { GameEvent_CheckTappedMana,type ManaProductionPlan } from "./GameEvent_CheckTappedMana";
import type { GameEvent_AddMana } from "./GameEvent_AddMana";
import Player from "@engine/Player";
import { type AppendGameRecord,type GameRecord,GameRecordType } from "./GameRecord";
import { snapshotCardState } from "@engine/CardState";

export enum AbilityActivationTiming {
    Normal,
    InstructedDuringResolution,
}

interface ActivationOptions {
    chosenX?: number;
    mode?: number;
    costCard?: CardObject;
    spentOnX?: ManaAmount;
    timing?: AbilityActivationTiming;
    spend?: ManaAmount;
    expectedMana?: ManaAmount;
    payment?: SelectedManaPayment;
}

export class GameEvent_ActivateAbility extends GameEvent {
    type = GameEventType.ActivateAbility;

    player: Player;
    permanent: Permanent;
    ability: Ability;
    readonly targets: readonly ActionTarget[];
    manaPlan?: ManaProductionPlan;

    constructor(player: Player, permanent: Permanent, ability: Ability, targets: readonly ActionTarget[] = [],
        private readonly options: ActivationOptions = {}) {
        super();

        this.player = player;
        this.permanent = permanent;
        this.ability = ability;
        this.targets = [...targets];

        // TODO: Log ability label
        this.label = `Player ${player.id} activated ability of ${permanent.logName} (TODO)`;
    }

    perform(record: AppendGameRecord): ActionResult {
        // 605.3a and 608.2c: An effect can instruct a player to activate a mana ability during resolution.
        const { timing, spend, expectedMana, payment, chosenX = 0, mode, costCard } = this.options;
        const instructed = timing === AbilityActivationTiming.InstructedDuringResolution
            && !!this.effect && game.stack.isResolving && !game.hasPendingPlayerInput;
        const allowManaWithoutPriority = instructed || playerActionManager.isPayingManaCost(this.player);
        if (!this.permanent.canActivate(this.ability, this.player, allowManaWithoutPriority))
            return false;

        const activation = this.ability.activationForMode(mode);
        if (!activation || (activation !== this.ability && !activation.canActivate(undefined, this.player)))
            return false;
        if (spend && (!activation.def.isManaAbility || !playerActionManager.isPayingManaCost(this.player)))
            return false;

        const targeter = activation.targeter;
        if (targeter ? !targeter.validateTargets(this.targets, chosenX) : this.targets.length > 0)
            return false;

        if (expectedMana) {
            this.manaPlan = GameEvent_CheckTappedMana.plans(this.permanent, this.ability)
                .find(plan => plan.mana.every((n, i) => n === expectedMana[i]));
            if (!this.manaPlan) return false;
        }
        const sourceName = this.permanent.displayName;
        const paid = activation.payActivationCost(undefined, spend, payment, chosenX, this.options.spentOnX, this.player, costCard,
            this.manaPlan?.activationValues);
        return afterSuccess(paid, () => this.finishActivation(activation, chosenX, sourceName, record));
    }

    private finishActivation(resolving: Ability, chosenX: number, sourceName: string, record: AppendGameRecord): boolean {
        if (game.priorityPlayer === this.player)
            game.notePriorityAction();

        // 602.2b, 601.2i: The ability becomes activated once all costs have been paid.
        const activation = {
            type: GameRecordType.AbilityActivated as const, ability: this.ability, player: this.player, sourceName,
            sourceState: snapshotCardState(this.permanent), tapsSource: resolving.tapsSource, targets: this.targets,
        };

        const inputs: Ability["slate"] = { ACTIVATED_ABILITY: [this.ability] };
        if (resolving.variableManaSymbols) inputs.X = [chosenX];
        if (resolving.manaSpentOnXKey) inputs[resolving.manaSpentOnXKey] = [...this.options.spentOnX];
        // 608.2h: Preserve the rules object paid as a cost for last known information.
        if (this.options.costCard) inputs[resolving.activationCardCost.saveAs] = [this.options.costCard];

        // 605.3b
        if (resolving.def.isManaAbility) {
            record(activation);
            const choices = this.manaPlan?.activationChoices;
            const occurrence = resolving.variableManaSymbols || this.options.costCard || choices?.length
                ? copyAbilityForResolution(resolving, this.player, inputs) : resolving;
            if (choices?.length)
                occurrence.plannedManaChoices = [...choices];
            this.resolveManaAbility(occurrence, record);
            return true;
        }

        const stackAbility = game.stack.abilityActivated(this.player, resolving, this.targets, inputs);
        record({ ...activation, stackAbility });

        return true;
    }

    private resolveManaAbility(ability: Ability, record: AppendGameRecord) {
        if (!ability.tapsSource) return ability.resolveActivation();

        // CR 106.12a: Count the mana actually produced by this activation, after replacements.
        const mana: ManaAmount = [0, 0, 0, 0, 0, 0];
        const stop = gameEventManager.onGamePerformed<GameEvent_AddMana>(GameEventType.AddMana,
            event => ManaUtility.addMana(mana, event.mana), { matches: event => event.effect?.ability === ability });
        const finish = (recordOutcome: (outcome: GameRecord) => void) => {
            stop();
            if (mana.some(n => n > 0))
                recordOutcome({ type: GameRecordType.TappedForMana, permanent: this.permanent, player: this.player, mana, cause: this });
        };
        if (gameEventManager.resolveInstructions(() => ability.resolveActivation(),
            () => finish(outcome => gameEventManager.records.publish([outcome], []))))
            finish(record);
    }
}
