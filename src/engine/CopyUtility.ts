import { CardDefinitionDraft } from "@engine/CardDefinitionDraft";
import { type Ability,type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import type { Characteristics } from "@engine/effects/Layers";
import gameEventManager from "@engine/events/GameEventManager";
import { Permanent } from "@engine/GameObject";
import { Battlefield } from "@engine/Zone";
import { type CardDef,definitionColours } from "~/defs";

export interface CopyOptions {
    copyFrom: GrammarKey;
    modify?: { signal: string; saveAs: GrammarKey };
}

function definitionFromSnapshot(values: Readonly<Characteristics>): Readonly<CardDef> {
    const { definition, name, rulesText, types, subtypes, power, toughness, abilities, colours } = values;
    const definitions = abilities.map(ability => ability.originalDefinition);
    const same = <T>(a: readonly T[], b: readonly T[] = []) => a.length === b.length && a.every((value, i) => value === b[i]);
    const baseColours = definitionColours(definition);
    const sameColours = baseColours.length === colours.size && baseColours.every(colour => colours.has(colour));
    if (sameColours && name === definition.name && rulesText === definition.oracle_text && power === definition.power && toughness === definition.toughness
        && same(types, definition.types) && same(subtypes, definition.subtypes) && same(definitions, definition.abilities))
        return definition;
    const snapshot = { ...definition, name, oracle_text: rulesText, types, subtypes: [...subtypes], power, toughness, abilities: definitions };
    if (!sameColours)
        snapshot.colours = [...colours];
    return snapshot;
}

export class CopyUtility {
    static getCopiableDefinition(original: Permanent): Readonly<CardDef> {
        return definitionFromSnapshot(gameEventManager.effects.layers.copiable(original));
    }

    static becomeCopyOf(recipient: Permanent, original: Permanent, modify?: (draft: CardDefinitionDraft) => void) {
        if (recipient.retired)
            return;

        // 613.2a, 707.2–3: Snapshot layer one and bind fresh abilities to the recipient.
        const values = gameEventManager.effects.layers.copiable(original);
        let definition = definitionFromSnapshot(values);
        if (modify) {
            // 707.9a–b: Abilities and characteristics added to this draft become copiable.
            const draft = new CardDefinitionDraft(definition);
            modify(draft);
            definition = draft.definition;
        }
        const copy = recipient.bindDefinition(definition);
        if (definition.cost === values.definition.cost)
            copy.cost = values.cost;

        // 613.7a: Static abilities acquired midgame use the copy effect's timestamp.
        const timestamp = gameEventManager.effects.layers.nextTimestamp();
        for (const ability of copy.abilities)
            ability.grantTimestamp = () => timestamp;
        recipient.installCopy(original.printedFace, copy, timestamp);
    }

    static copyFromSlate(ability: Ability, recipient: Permanent, { copyFrom, modify }: CopyOptions) {
        const original = resolveAbilityGrammar(copyFrom, ability);
        if (!(original instanceof Permanent && original.zone instanceof Battlefield))
            return;
        CopyUtility.becomeCopyOf(recipient, original, modify && (draft => {
            const { signal, saveAs } = modify;
            const previous = ability.slate[saveAs];
            ability.slate[saveAs] = [draft];
            try {
                ability.fireSignal(signal);
            } finally {
                if (previous === undefined)
                    delete ability.slate[saveAs];
                else
                    ability.slate[saveAs] = previous;
            }
        }));
    }
}
