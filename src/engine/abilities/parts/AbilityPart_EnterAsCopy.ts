import { CopyUtility,type CopyOptions } from "@engine/CopyUtility";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { Permanent } from "@engine/GameObject";
import { AbilityPart_AsEnters } from "./AbilityPart_AsEnters";
import { EntryReplacementOrder } from "./AbilityPart";

@RegisterAbilityPart
export class AbilityPart_EnterAsCopy extends AbilityPart_AsEnters implements CopyOptions {
    copyFrom: CopyOptions["copyFrom"];
    modify?: CopyOptions["modify"];
    override readonly entryReplacementOrder = EntryReplacementOrder.Copy;

    replaceEntry(entering: Permanent, resume: () => void) {
        // 614.12a, 707.5: Keep the entry pending until the copy source is determined.
        super.replaceEntry(entering, () => {
            CopyUtility.copyFromSlate(this.ability, entering, this);
            resume();
        });
    }
}
