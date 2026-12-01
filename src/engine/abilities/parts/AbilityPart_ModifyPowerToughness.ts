import { type AbilityAmount,resolveAbilityAmount } from "@engine/abilities/AbilityAmount";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { statModifier } from "@engine/effects/PowerToughness";
import { AbilityPart_PermanentEffect } from "./AbilityPart_PermanentEffect";

@RegisterAbilityPart
export class AbilityPart_ModifyPowerToughness extends AbilityPart_PermanentEffect {
    power: AbilityAmount = 0;
    toughness: AbilityAmount = 0;

    protected layerChanges() {
        const amounts = () => [resolveAbilityAmount(this.power, this.ability),
            resolveAbilityAmount(this.toughness, this.ability)] as const;
        if (this.continuous) return [statModifier(() => {
            const [power, toughness] = amounts();
            return [power ?? 0, toughness ?? 0];
        })];
        // CR 608.2h: Read a resolving effect's variable amounts once.
        const [power, toughness] = amounts();
        return power === undefined || toughness === undefined ? [] : [statModifier(() => [power, toughness])];
    }
}
