import type { Ability } from "@engine/abilities/Ability";
import type { ResolutionPreview } from "@engine/abilities/ResolutionPreview";
import type { ZoneKind } from "@engine/Zone";
import { defineComputedProperty } from "@utility/objectUtility";
import { AbilityPart_ModeEffect } from "./AbilityPart_ModeEffect";

export abstract class AbilityPart_SlateValue extends AbilityPart_ModeEffect {
    saveAs: string;
    outSignal?: string;
    protected readonly activeZone?: ZoneKind;
    private clearValue?: () => void;

    protected abstract values(): readonly unknown[];

    continuousValues(key: string) {
        if (this.continuous && key === this.saveAs) return this.values();
    }

    setup(ability: Ability) {
        super.setup(ability);
        if (this.continuous && (!this.activeZone || ability.source.zone?.kind === this.activeZone))
            this.clearValue = defineComputedProperty(ability.slate, this.saveAs, () => this.values());
    }

    cleanup() {
        this.clearValue?.();
        this.clearValue = undefined;
    }

    perform() {
        this.ability.slate[this.saveAs] = this.values();
        if (this.outSignal) this.ability.fireSignal(this.outSignal);
    }

    previewResolution(signal: string, preview: ResolutionPreview) {
        if (this.continuous || signal !== this.inSignal) return;
        this.ability.slate[this.saveAs] = this.values();
        if (this.outSignal) preview.fireSignal(this.outSignal);
    }
}
