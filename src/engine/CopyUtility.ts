import { CardDefinitionDraft } from "@engine/CardDefinitionDraft";
import { type Ability,type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import type { Characteristics } from "@engine/effects/Layers";
import gameEventManager from "@engine/events/GameEventManager";
import { Permanent,Spell } from "@engine/GameObject";
import { Battlefield } from "@engine/Zone";
import { type CardDef,definitionColours } from "~/defs";

export interface CopyOptions {
    copyFrom: GrammarKey;
    modify?: { signal: string; saveAs: GrammarKey };
}

type CopyModification = NonNullable<CopyOptions["modify"]> & { ability: Ability };

function definitionFromSnapshot(values: Readonly<Characteristics>): Readonly<CardDef> {
    const { definition, name, types, supertypes, subtypes, power, toughness, abilities, colours } = values;
    const definitions = abilities.map(ability => ability.originalDefinition);
    const same = <T>(a: readonly T[], b: readonly T[] = []) => a.length === b.length && a.every((value, i) => value === b[i]);
    const baseColours = definitionColours(definition);
    const sameColours = baseColours.length === colours.size && baseColours.every(colour => colours.has(colour));
    if (sameColours && name === definition.name && power === definition.power && toughness === definition.toughness
        && same(types, definition.types) && same(supertypes, definition.supertypes)
        && same(subtypes, definition.subtypes) && same(definitions, definition.abilities))
        return definition;
    const snapshot = { ...definition, name, types, supertypes, subtypes: [...subtypes], power, toughness, abilities: definitions };
    if (!sameColours)
        snapshot.colours = [...colours];
    return snapshot;
}

function prepareCopyDefinition(values: Readonly<Characteristics>, modify?: CopyModification): Readonly<CardDef> {
    const definition = definitionFromSnapshot(values);
    if (!modify) return definition;

    // 707.9a–b: Changes made to the draft become part of the copy's copiable values.
    const draft = new CardDefinitionDraft(definition);
    const { ability, signal, saveAs } = modify;
    const previous = ability.slate[saveAs];
    ability.slate[saveAs] = [draft];
    try {
        ability.fireSignal(signal);
        return draft.definition;
    } finally {
        if (previous === undefined)
            delete ability.slate[saveAs];
        else
            ability.slate[saveAs] = previous;
    }
}

export class CopyUtility {
    static getCopiableDefinition(original: Permanent | Spell, modify?: CopyModification): Readonly<CardDef> {
        let values = gameEventManager.effects.layers.copiable(original);
        if (original instanceof Spell && original.chosenMode !== undefined) {
            // 707.10: The copy binds the chosen mode separately from the card's other abilities.
            const mode = original.getSpellModeAbilities(original.chosenMode);
            values = { ...values, abilities: values.abilities.filter(ability => !mode.includes(ability)) };
        }
        return prepareCopyDefinition(values, modify);
    }

    static becomeCopyOf(recipient: Permanent, original: Permanent, modify?: CopyModification) {
        if (recipient.retired)
            return;

        // 613.2a, 707.2–3: Snapshot layer one and bind fresh abilities to the recipient.
        const values = gameEventManager.effects.layers.copiable(original);
        const definition = prepareCopyDefinition(values, modify);
        const copy = recipient.bindDefinition(definition);
        if (definition.cost === values.definition.cost)
            copy.cost = values.cost;

        // 613.7a: Static abilities acquired midgame use the copy effect's timestamp.
        const timestamp = gameEventManager.effects.layers.nextTimestamp();
        for (const ability of copy.abilities)
            ability.grantTimestamp = () => timestamp;
        // CR 707.2: A copy of a face-down creature is face up, with the anonymous copiable values.
        const face = original.faceDown ? { ...definition, image_url: recipient.card.def.image_url, artCrop: recipient.card.def.artCrop, artist: recipient.card.def.artist }
            : original.printedFace;
        recipient.installCopy(face, copy, timestamp);
    }

    static copyFromSlate(ability: Ability, recipient: Permanent, { copyFrom, modify }: CopyOptions) {
        const original = resolveAbilityGrammar(copyFrom, ability);
        if (!(original instanceof Permanent && original.zone instanceof Battlefield))
            return;
        CopyUtility.becomeCopyOf(recipient, original, modify && { ...modify, ability });
    }
}
