import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import Player from "@engine/Player";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_LoseLife extends AbilityPart_Effect {
    target: GrammarKey;
    amount: number | GrammarKey;

    perform() {
        const player = resolveAbilityGrammar(this.target, this.ability);
        const amount = typeof this.amount === "number" ? this.amount : resolveAbilityGrammar(this.amount, this.ability);
        // 107.1b and 119.3: Losing life reduces the life total by a nonnegative amount.
        if (player instanceof Player && player.lossReason === undefined && typeof amount === "number" && Number.isSafeInteger(amount) && amount > 0)
            player.life -= amount;
    }
}
