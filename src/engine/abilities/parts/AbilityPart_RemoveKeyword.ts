import { RegisterAbilityPart } from "@engine/abilities/registry";
import { removeAbilities } from "@engine/effects/AbilityGrant";
import type { Keyword } from "~/defs";
import { AbilityPart_PermanentEffect } from "./AbilityPart_PermanentEffect";

@RegisterAbilityPart
export class AbilityPart_RemoveKeyword extends AbilityPart_PermanentEffect {
    keyword: Keyword;

    protected layerChanges() {
        return [removeAbilities(ability => ability.def.keyword === this.keyword)];
    }
}
