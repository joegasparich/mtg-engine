import { setBasicLandType } from "@engine/abilities/BasicLandTypeChange";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type BasicLandType,CardType } from "~/defs";
import { isBasicLandType } from "~/rulesWords";
import { AbilityPart_PermanentEffect } from "./AbilityPart_PermanentEffect";

@RegisterAbilityPart
export class AbilityPart_SetBasicLandType extends AbilityPart_PermanentEffect {
    landType: BasicLandType | { from: string };

    private get basicLandType(): BasicLandType | undefined {
        if (typeof this.landType === "string") return this.landType;
        const chosen = this.ability.slate[this.landType.from]?.[0];
        return isBasicLandType(chosen) ? chosen : undefined;
    }

    protected recipients() {
        return super.recipients().filter(object => object.hasType(CardType.Land));
    }

    protected layerChanges() {
        if (this.continuous) return [setBasicLandType(() => this.basicLandType)];
        const type = this.basicLandType;
        return type ? [setBasicLandType(() => type)] : [];
    }
}
