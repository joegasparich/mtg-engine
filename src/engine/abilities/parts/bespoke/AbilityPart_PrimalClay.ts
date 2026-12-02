import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type OptionChoice,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import type { Permanent } from "@engine/GameObject";
import { Keyword } from "~/defs";
import { AbilityPart,type FinishEntryReplacement } from "../AbilityPart";

const forms = [
    { label: "3/3", power: 3, toughness: 3 },
    { label: "2/2 with flying", power: 2, toughness: 2, keyword: Keyword.Flying },
    { label: "1/6 Wall with defender", power: 1, toughness: 6, keyword: Keyword.Defender, subtype: "Wall" },
] as const;

@RegisterAbilityPart
export class AbilityPart_PrimalClay extends AbilityPart {
    replaceEntry(entering: Permanent, resume: FinishEntryReplacement) {
        const player = entering.controller;
        const choice: OptionChoice = {
            kind: ResolutionChoiceKind.Option, player, sourceName: entering.name,
            prompt: "Choose how this creature enters.", options: forms.map(form => form.label),
            submit: (actor, index) => game.submitResolutionChoice(choice, actor,
                () => Number.isInteger(index) && !!forms[index], () => {
                    const form = forms[index];
                    const { abilities, subtypes } = gameEventManager.effects.layers.copiable(entering);
                    // CR 707.5: A copy entering as Primal Clay can already have another form's subtype or ability.
                    const nextSubtypes = "subtype" in form && !subtypes.includes(form.subtype) ? [...subtypes, form.subtype] : subtypes;
                    const nextAbilities = "keyword" in form && !abilities.some(ability => ability.def.keyword === form.keyword)
                        ? [...abilities, entering.createAbility({ keyword: form.keyword, parts: {} })] : abilities;
                    entering.applyCopiableEntryChanges({
                        power: form.power, toughness: form.toughness, subtypes: nextSubtypes, abilities: nextAbilities,
                    });
                    resume();
                }),
        };
        game.openResolutionChoice(choice);
    }
}
