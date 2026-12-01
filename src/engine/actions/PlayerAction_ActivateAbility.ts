import { Ability } from "@engine/abilities";
import { ManaPaymentSelection,type SelectedManaPayment } from "@engine/SelectedManaPayment";
import { PlayerAction } from "@engine/actions/PlayerAction";
import { game } from "@engine/Game";
import { type ManaAmount,ManaUtility } from "@engine/mana";
import { type ManaSpendChoice,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import playerActionManager,{ type ActionTarget } from "@engine/actions/PlayerActionManager";
import { Permanent } from "@engine/GameObject";
import { GameEvent_ActivateAbility } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import Player from "@engine/Player";

export class PlayerAction_ActivateAbility extends PlayerAction<Permanent> {
    ability: Ability;

    constructor(permanent: Permanent, ability: Ability) {
        super(permanent, ability.def.priorityPhases);

        this.ability = ability;
    }

    label() {
        return this.ability.activateString;
    }

    perform(player: Player) {
        if (!player || !this.object.canActivate(this.ability, player))
            return;

        const symbols = this.ability.variableManaSymbols;
        if (!symbols) return this.chooseTargets(player, 0);
        const selection = this.ability.activationPaymentSelection(player);
        const cost = (x: number) => this.ability.activationManaCost(undefined, x);
        const max = playerActionManager.maxAffordableVariablePayment(selection, symbols, cost);
        if (max >= 0)
            game.requestNumberChoice({ kind: ResolutionChoiceKind.X, player, sourceName: this.object.name, max },
                x => this.chooseManaTypes(player, x), x => game.infiniteMana || selection.canPay(cost(x)));
    }

    private chooseManaTypes(player: Player, x: number) {
        if (!this.ability.manaSpentOnXKey) return this.chooseTargets(player, x);
        const total = Math.min(x * this.ability.variableManaSymbols, this.ability.activationManaCost(undefined, x)[6]);
        if (!total) return this.chooseTargets(player, x, [0, 0, 0, 0, 0, 0]);
        const selection = this.ability.activationPaymentSelection(player);
        const choice: ManaSpendChoice = {
            kind: ResolutionChoiceKind.ManaSpend, player, sourceName: this.object.name, total,
            canPay: spend => ManaUtility.isAmount(spend) && ManaUtility.asGeneric(spend) === total
                && (game.infiniteMana || selection.canPay(this.ability.activationManaCost(undefined, x, spend))),
            submit: (actor, spend) => game.submitResolutionChoice(choice, actor,
                () => spend === null || choice.canPay(spend), () => { if (spend) this.chooseTargets(player, x, spend); }),
        };
        game.openResolutionChoice(choice);
    }

    private chooseTargets(player: Player, chosenX: number, spentOnX?: ManaAmount) {
        const activate = (targets: readonly ActionTarget[] = []) => {
            const commit = (payment?: SelectedManaPayment) => gameEventManager.addEvent(
                new GameEvent_ActivateAbility(player, this.object, this.ability, targets, { payment, chosenX, spentOnX }));
            const cost = this.ability.activationManaCost(undefined, chosenX, spentOnX);
            const reserved = this.ability.tapsSource ? this.object : undefined;
            if (spentOnX && !playerActionManager.canAutoPayManaCost(cost, player, reserved))
                this.ability.activationPaymentSelection(player).choose(cost, this.object.name, commit);
            else ManaPaymentSelection.offerForAutoPay(player, cost, this.object.name, commit, reserved);
        };
        const targeter = this.ability.targeter;
        // 602.2b and 601.2c: Choose targets before paying activation costs.
        if (targeter) targeter.chooseTargets(player, activate);
        else activate();
    }
}
