import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { Permanent } from "@engine/GameObject";
import { AbilityPart,type FinishEntryReplacement } from "./AbilityPart";

@RegisterAbilityPart
export class AbilityPart_EntersTapped extends AbilityPart {
    replaceEntry(entering: Permanent, resume: FinishEntryReplacement) {
        // 614.1d, 603.2e: Entering tapped isn't a change from untapped to tapped.
        entering.tapped = true;
        resume();
    }
}
