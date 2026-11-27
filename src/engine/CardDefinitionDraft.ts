import type { AbilityDef,CardDef } from "~/defs";

export class CardDefinitionDraft {
    readonly definition: CardDef;

    constructor(original: Readonly<CardDef>) {
        this.definition = { ...original };
    }

    grantAbility(grant: AbilityDef) {
        const definition = this.definition;
        definition.abilities = [...(definition.abilities ?? []), grant];
        if (grant.rulesText) {
            definition.oracle_text = [definition.oracle_text, grant.rulesText].filter(Boolean).join("\n");
            if (definition.rulesTextTemplate)
                definition.rulesTextTemplate += "\n" + grant.rulesText;
        }
    }
}
