import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CopyUtility,type CopyOptions } from "@engine/CopyUtility";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_CopySpell } from "@engine/events/GameEvent_CopySpell";
import { game } from "@engine/Game";
import { Spell } from "@engine/GameObject";
import Player from "@engine/Player";
import { OptionalDecision } from "@engine/events/GameEvent_ResolutionChoice";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_CopySpell extends AbilityPart_Effect {
    target: GrammarKey;
    modify?: CopyOptions["modify"];
    chooseNewTargets = false;
    player?: GrammarKey;
    optional = false;

    perform(effect: OneShotEffect) {
        const spell = resolveAbilityGrammar(this.target, this.ability);
        const controller = this.player ? resolveAbilityGrammar(this.player, this.ability)
            : this.ability.controller ?? this.ability.source.controller;
        if (!(spell instanceof Spell) || spell.zone !== game.stack || !(controller instanceof Player)) return;

        const copy = () => {
            const definition = CopyUtility.getCopiableDefinition(spell, this.modify && { ...this.modify, ability: this.ability });
            const event = new GameEvent_CopySpell(spell, controller, definition);
            if (this.chooseNewTargets) event.copy.chooseNewTargets(() => effect.emit(event));
            else effect.emit(event);
        };
        if (this.optional) game.requestOptionalChoice({
            player: controller, sourceName: this.ability.source.name, prompt: `Copy ${spell.name}?`,
            acceptLabel: "Copy", declineLabel: "Decline",
        }, decision => { if (decision === OptionalDecision.Accept) copy(); });
        else copy();
    }
}
