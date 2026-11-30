import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CopyUtility,type CopyOptions } from "@engine/CopyUtility";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_CopySpell } from "@engine/events/GameEvent_CopySpell";
import { game } from "@engine/Game";
import { Spell } from "@engine/GameObject";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_CopySpell extends AbilityPart_Effect {
    target: GrammarKey;
    modify?: CopyOptions["modify"];
    chooseNewTargets = false;

    perform(effect: OneShotEffect) {
        const spell = resolveAbilityGrammar(this.target, this.ability);
        if (!(spell instanceof Spell) || spell.zone !== game.stack) return;

        const definition = CopyUtility.getCopiableDefinition(spell, this.modify && { ...this.modify, ability: this.ability });
        const event = new GameEvent_CopySpell(spell, this.ability.controller ?? this.ability.source.controller, definition);
        if (this.chooseNewTargets) event.copy.chooseNewTargets(() => effect.emit(event));
        else effect.emit(event);
    }
}
