import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { CardDefinitionDraft } from "@engine/CardDefinitionDraft";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type CardColour,type CardDef,type CardType,isCardColour } from "~/defs";
import { AbilityPart } from "./AbilityPart";

@RegisterAbilityPart
export class AbilityPart_ModifyCardDefinition extends AbilityPart {
    inSignal: string;
    on: GrammarKey;
    addTypes: readonly CardType[] = [];
    colour?: CardColour;
    coloursFrom?: GrammarKey;
    powerToughness?: Pick<CardDef, "power" | "toughness">;

    onSignalFired(signal: string) {
        if (signal !== this.inSignal)
            return;
        const draft = resolveAbilityGrammar(this.on, this.ability);
        if (!(draft instanceof CardDefinitionDraft))
            return;
        const { definition } = draft;
        if (this.addTypes.length)
            definition.types = [...new Set([...definition.types, ...this.addTypes])];
        if (this.colour) {
            definition.colours = [this.colour];
        } else if (this.coloursFrom) {
            const colours = resolveAbilityGrammar(this.coloursFrom, this.ability);
            if (Array.isArray(colours) && colours.every(isCardColour))
                definition.colours = [...colours];
        }
        if (this.powerToughness) {
            const { power, toughness } = this.powerToughness;
            Object.assign(definition, { power, toughness });
        }
    }
}
