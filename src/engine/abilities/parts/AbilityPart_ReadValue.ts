import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { ResolutionPreview } from "@engine/abilities/ResolutionPreview";
import { AbilityPart_Effect } from "./effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_ReadValue extends AbilityPart_Effect {
    value: GrammarKey;
    saveAs: string;
    outSignal?: string;

    private read() {
        const value = resolveAbilityGrammar(this.value, this.ability);
        this.ability.slate[this.saveAs] = value === undefined ? [] : [value];
    }

    perform() {
        this.read();
        if (this.outSignal)
            this.ability.fireSignal(this.outSignal);
    }

    previewResolution(signal: string, preview: ResolutionPreview) {
        if (signal !== this.inSignal) return;
        this.read();
        if (this.outSignal) preview.fireSignal(this.outSignal);
    }
}
