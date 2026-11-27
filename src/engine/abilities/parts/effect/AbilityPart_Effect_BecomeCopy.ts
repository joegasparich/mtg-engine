import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { CopyUtility,type CopyOptions } from "@engine/CopyUtility";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { Permanent } from "@engine/GameObject";
import { Battlefield } from "@engine/Zone";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_BecomeCopy extends AbilityPart_Effect implements CopyOptions {
    target: GrammarKey;
    copyFrom: GrammarKey;
    modify?: CopyOptions["modify"];

    perform() {
        const recipient = resolveAbilityGrammar(this.target, this.ability);
        if (recipient instanceof Permanent && recipient.zone instanceof Battlefield)
            CopyUtility.copyFromSlate(this.ability, recipient, this);
    }
}
