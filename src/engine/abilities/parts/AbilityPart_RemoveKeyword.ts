import { RegisterAbilityPart } from "@engine/abilities/registry";
import { removeAbilities } from "@engine/effects/AbilityGrant";
import { type BasicLandType,Keyword,type NonbasicLandType } from "~/defs";
import { AbilityPart_Landwalk } from "./AbilityPart_Landwalk";
import { AbilityPart_PermanentEffect } from "./AbilityPart_PermanentEffect";

@RegisterAbilityPart
export class AbilityPart_RemoveKeyword extends AbilityPart_PermanentEffect {
    keyword?: Keyword;
    landwalk = false;
    landType?: BasicLandType | NonbasicLandType;

    protected layerChanges() {
        // CR 702.22b: Losing banding also removes every variant of bands with other.
        return [removeAbilities(ability => this.landwalk
            ? ability.parts.some(part => part instanceof AbilityPart_Landwalk && (!this.landType || part.landType === this.landType))
            : ability.def.keyword === this.keyword || (this.keyword === Keyword.Banding && ability.def.keyword === Keyword.BandsWithOther))];
    }
}
