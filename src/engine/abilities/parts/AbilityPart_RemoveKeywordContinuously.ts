import type { GrammarKey } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { getObjectsFromSlateInZones } from "@engine/abilities/ZoneSelection";
import { removeAbilities } from "@engine/effects/AbilityGrant";
import { Battlefield } from "@engine/Zone";
import type { Keyword } from "~/defs";
import { AbilityPart } from "./AbilityPart";

@RegisterAbilityPart
export class AbilityPart_RemoveKeywordContinuously extends AbilityPart {
    permanentsFrom: GrammarKey;
    keyword: Keyword;

    layerEffect() {
        return { selectionKey: this.permanentsFrom,
            select: () => getObjectsFromSlateInZones(this.ability, this.permanentsFrom, Battlefield),
            changes: [removeAbilities(ability => ability.def.keyword === this.keyword)] };
    }
}
