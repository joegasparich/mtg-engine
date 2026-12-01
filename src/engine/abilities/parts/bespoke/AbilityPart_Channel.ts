import { makeAbility } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { game } from "@engine/Game";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Channel extends AbilityPart_Effect {
    perform() {
        const { source } = this.ability;
        const player = this.ability.controller ?? source.controller;
        const ability = makeAbility({ parts: {
            AbilityPart_Activate_PayLife: { amount: 1 },
            AbilityPart_Effect_AddMana: { target: "CONTROLLER", mana: "{C}" },
        } }, source);
        game.registerSpecialActionUntilEndOfTurn({
            player, ability, label: "Channel · Pay 1 life to add {C}", manaPaymentUses: () => player.life,
        });
    }
}
