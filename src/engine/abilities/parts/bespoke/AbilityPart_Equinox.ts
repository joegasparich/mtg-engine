import { resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { previewSpellDestruction } from "@engine/abilities/ResolutionPreview";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_Counter } from "@engine/events/GameEvent_Counter";
import { Spell } from "@engine/GameObject";
import { CardType } from "~/defs";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Equinox extends AbilityPart_Effect {
    perform(effect: OneShotEffect) {
        const spell = resolveAbilityGrammar("SPELL", this.ability);
        if (!(spell instanceof Spell)) return;

        // CR 701.8a, 704.5g: A spell destroying a land directly differs from a state-based destruction.
        const destroysLand = [...previewSpellDestruction(spell)].some(permanent =>
            permanent.controller === this.ability.controller && permanent.hasType(CardType.Land));
        if (destroysLand) effect.emit(new GameEvent_Counter(spell));
    }
}
