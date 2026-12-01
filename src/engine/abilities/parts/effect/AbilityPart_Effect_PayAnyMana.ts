import { observeResult } from "@engine/ActionResult";
import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import playerActionManager from "@engine/actions/PlayerActionManager";
import { type ManaAmountPaymentChoice,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import { ManaPaymentSelection } from "@engine/SelectedManaPayment";
import { type ManaCost } from "@engine/mana";
import Player from "@engine/Player";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_PayAnyMana extends AbilityPart_Effect {
    player: GrammarKey;
    saveAs: string;
    outSignal?: string;

    perform() {
        const player = resolveAbilityGrammar(this.player, this.ability);
        if (!(player instanceof Player))
            return;

        const finish = (paid: number) => {
            this.ability.slate[this.saveAs] = [paid];
            if (this.outSignal)
                this.ability.fireSignal(this.outSignal);
        };

        if (player.lossReason !== undefined) return finish(0);

        // CR 608.2g: Include mana abilities available during the payment.
        const max = game.infiniteMana ? Number.MAX_SAFE_INTEGER
            : ManaPaymentSelection.forAutoPay(player).upperManaBound().total;
        if (max === 0) {
            finish(0);
            return;
        }

        const currentGame = game;
        const choice: ManaAmountPaymentChoice = {
            kind: ResolutionChoiceKind.ManaAmountPayment, player, max,
            sourceName: this.ability.source.name,
            canChoose: amount => Number.isSafeInteger(amount) && amount >= 0 && amount <= max
                && playerActionManager.canFundManaCost([0, 0, 0, 0, 0, 0, amount], player),
            submit: (actor, amount) => {
                const cost: ManaCost = [0, 0, 0, 0, 0, 0, amount];
                currentGame.submitResolutionChoice(choice, actor,
                    () => choice.canChoose(amount),
                    () => ManaPaymentSelection.offerForAutoPay(player, cost, this.ability.source.name, payment => {
                        const paid = payment ? ManaPaymentSelection.forAutoPay(player).validate(cost, payment)
                            && playerActionManager.paySelectedMana(player, cost, payment, () => true)
                            : playerActionManager.payManaCost(cost, player);
                        observeResult(paid, success => finish(success ? amount : 0));
                    }, undefined, () => finish(0)));
            },
        };
        currentGame.openResolutionChoice(choice);
    }
}
