import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { abilityGrant } from "@engine/effects/AbilityGrant";
import { BasicLandType } from "~/defs";
import { AbilityPart_PermanentEffect } from "../AbilityPart_PermanentEffect";

@RegisterAbilityPart
export class AbilityPart_Effect_GrantLandwalk extends AbilityPart_PermanentEffect {
    landTypeFrom: GrammarKey;

    protected layerChanges(timestamp: () => number) {
        const landType = resolveAbilityGrammar(this.landTypeFrom, this.ability) as BasicLandType;
        if (!Object.values(BasicLandType).includes(landType)) return [];

        const grant = abilityGrant({
            rulesText: `{land:${landType}:walk:capital}`,
            parts: { AbilityPart_Landwalk: { landType } },
        }, this.ability.source, timestamp);
        return [grant.change];
    }
}
