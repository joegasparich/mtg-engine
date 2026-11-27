import { resolveAbilityGrammar,type GrammarKey } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { modifyPowerToughness } from "@engine/effects/PowerToughness";
import gameEventManager from "@engine/events/GameEventManager";
import { Permanent } from "@engine/GameObject";
import { Battlefield } from "@engine/Zone";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_ModifyPowerToughnessUntilEndOfTurn extends AbilityPart_Effect {
    recipient: GrammarKey;
    power: number | GrammarKey = 0;
    toughness: number | GrammarKey = 0;

    perform() {
        const recipient = resolveAbilityGrammar(this.recipient, this.ability);
        if (!(recipient instanceof Permanent) || !(recipient.zone instanceof Battlefield))
            return;

        // 608.2h: Read variable amounts once, when the effect is applied.
        const power = typeof this.power === "number" ? this.power : resolveAbilityGrammar(this.power, this.ability);
        const toughness = typeof this.toughness === "number" ? this.toughness : resolveAbilityGrammar(this.toughness, this.ability);
        if (typeof power !== "number" || typeof toughness !== "number")
            return;

        // 611.2a, 611.2c, and 514.2: Fix the recipient at resolution and end the effect during cleanup.
        gameEventManager.startContinuousUntilEndOfTurn(this.ability, modifyPowerToughness([recipient], power, toughness));
    }
}
