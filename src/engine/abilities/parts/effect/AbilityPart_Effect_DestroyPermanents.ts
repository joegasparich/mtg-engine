import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { ResolutionPreview } from "@engine/abilities/ResolutionPreview";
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

    private recipients() {
        return this.ability.readSlateValues(this.permanentsFrom)
            .filter((object): object is Permanent => object instanceof Permanent && object.zone instanceof Battlefield);
    }

    perform(effect: OneShotEffect) {
        const events = this.recipients().map(permanent => new GameEvent_DestroyPermanent(permanent));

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

    previewResolution(signal: string, preview: ResolutionPreview) {
        if (signal !== this.inSignal) return;
        const destroyed = this.recipients().filter(permanent => preview.destroy(permanent));
        if (this.saveAs) this.ability.slate[this.saveAs] = destroyed;
        if (this.outSignal) preview.fireSignal(this.outSignal);
    }
}
