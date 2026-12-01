import { Ability } from "@engine/abilities";
import { ManaPaymentSelection,type SelectedManaPayment } from "@engine/SelectedManaPayment";
import { PlayerAction } from "@engine/actions/PlayerAction";
import { game } from "@engine/Game";
import { ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import playerActionManager,{ type ActionTarget } from "@engine/actions/PlayerActionManager";
import { Permanent } from "@engine/GameObject";
import { GameEvent_ActivateAbility } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import Player from "@engine/Player";

export class PlayerAction_ActivateAbility extends PlayerAction<Permanent> {
    ability: Ability;

    constructor(permanent: Permanent, ability: Ability) {
        super(permanent);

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
        const selection = ManaPaymentSelection.forAutoPay(player, this.ability.tapsSource ? this.object : undefined);
        const cost = (x: number) => this.ability.activationManaCost(undefined, x);
        const max = playerActionManager.maxAffordableVariablePayment(selection, symbols, cost);
        if (max >= 0)
            game.requestNumberChoice({ kind: ResolutionChoiceKind.X, player, sourceName: this.object.name, max },
                x => this.chooseTargets(player, x), x => game.infiniteMana || selection.canPay(cost(x)));
    }

    private chooseTargets(player: Player, chosenX: number) {
        const activate = (targets: readonly ActionTarget[] = []) => {
            const commit = (payment?: SelectedManaPayment) => gameEventManager.addEvent(
                new GameEvent_ActivateAbility(player, this.object, this.ability, targets, { payment, chosenX }));
            ManaPaymentSelection.offerForAutoPay(player, this.ability.activationManaCost(undefined, chosenX), this.object.name, commit,
                this.ability.tapsSource ? this.object : undefined);
        };
        const targeter = this.ability.targeter;
        // 602.2b and 601.2c: Choose targets before paying activation costs.
        if (targeter) targeter.chooseTargets(player, activate);
        else activate();
    }
}
