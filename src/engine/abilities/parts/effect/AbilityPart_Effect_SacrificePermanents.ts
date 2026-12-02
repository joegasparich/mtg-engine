import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { getObjectsFromSlateInZones } from "@engine/abilities/ZoneSelection";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_SacrificePermanent } from "@engine/events/GameEvent_ChangeCardZone";
import Player from "@engine/Player";
import { Battlefield } from "@engine/Zone";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_SacrificePermanents extends AbilityPart_Effect {
    permanentsFrom: GrammarKey;
    player?: GrammarKey;
    eachController = false;
    saveAs?: string;
    outSignal?: string;

    perform(effect: OneShotEffect) {
        const { ability } = this;
        const player = this.player ? resolveAbilityGrammar(this.player, ability) : ability.controller ?? ability.source.controller;
        if (!(player instanceof Player)) return;

        const permanents = new Set(getObjectsFromSlateInZones(ability, this.permanentsFrom, Battlefield));
        const sacrifices = [...permanents].filter(permanent => this.eachController || permanent.controller === player)
            .map(permanent => new GameEvent_SacrificePermanent(permanent.controller, permanent));
        if (sacrifices.length === 1)
            effect.emit(sacrifices[0]);
        else if (sacrifices.length)
            effect.performSimultaneous(sacrifices);
        if (this.saveAs || this.outSignal) effect.continueResolution(() => {
            if (this.saveAs) ability.slate[this.saveAs] = sacrifices.filter(event => event.newObject).map(event => event.permanent);
            if (this.outSignal) ability.fireSignal(this.outSignal);
        });
    }
}
