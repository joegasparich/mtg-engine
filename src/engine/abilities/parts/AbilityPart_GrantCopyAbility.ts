import { type GrammarKey,resolveAbilityGrammar,resolveAbilityGrant } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CardDefinitionDraft } from "@engine/CardDefinitionDraft";
import type { AbilityDef } from "~/defs";
import { AbilityPart_Effect } from "./effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_GrantCopyAbility extends AbilityPart_Effect {
    on: GrammarKey;
    grant: GrammarKey | AbilityDef;
    passValues?: readonly string[];

    perform() {
        const draft = resolveAbilityGrammar(this.on, this.ability);
        if (!(draft instanceof CardDefinitionDraft))
            return;

        const grant = resolveAbilityGrant(this.ability, this.grant, this.passValues);
        if (grant)
            draft.grantAbility(grant);
    }
}
