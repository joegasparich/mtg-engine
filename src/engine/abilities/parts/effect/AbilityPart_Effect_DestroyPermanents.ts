import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_DestroyPermanent } from "@engine/events";
import { Permanent } from "@engine/GameObject";
import { Battlefield,Graveyard } from "@engine/Zone";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_DestroyPermanents extends AbilityPart_Effect {
    permanentsFrom: string;
    saveAs?: string;
    outSignal?: string;

    perform(effect: OneShotEffect) {
        const objects = this.ability.slate[this.permanentsFrom] ?? [];
        const events = objects
            .filter((object): object is Permanent => object instanceof Permanent && object.zone instanceof Battlefield)
            .map(permanent => new GameEvent_DestroyPermanent(permanent));

        // 608.2f and 701.8a: Destroy the permanents simultaneously into their owners' graveyards.
        if (events.length)
            effect.performSimultaneous([...events]);

        if (this.saveAs || this.outSignal) {
            effect.continueResolution(() => {
                // 701.8a: Only successful moves into a graveyard count as destroyed this way.
                if (this.saveAs)
                    this.ability.slate[this.saveAs] = events.filter(event => event.newObject && event.newZone instanceof Graveyard)
                        .map(event => event.permanent);
                if (this.outSignal)
                    this.ability.fireSignal(this.outSignal);
            });
        }
    }
}
