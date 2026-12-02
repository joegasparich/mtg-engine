import type { GrammarKey } from "@engine/abilities";
import type { ResolutionPreview } from "@engine/abilities/ResolutionPreview";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_DestroyPermanent,GameEvent_RegeneratePermanent } from "@engine/events";
import { ZoneKind } from "@engine/Zone";
import { AbilityPart_RuleEffect } from "./AbilityPart_RuleEffect";

@RegisterAbilityPart
export class AbilityPart_PreventRegeneration extends AbilityPart_RuleEffect {
    recipient?: GrammarKey;

    previewResolution(signal: string, preview: ResolutionPreview) {
        if (signal === this.inSignal && !this.continuous && !this.recipient)
            preview.preventRegeneration();
    }
    protected get activeZone() { return this.recipient ? ZoneKind.Battlefield : ZoneKind.Stack; }

    protected rule(): ContinuousEffect {
        // CR 701.19c: Prohibit regeneration of the recipient, or regeneration from this spell's destruction.
        if (this.recipient) {
            const recipient = this.reference(this.recipient);
            return { kind: ContinuousEffectKind.CheckOverride,
                allow: (_event, _source, replacement) => replacement instanceof GameEvent_RegeneratePermanent
                    && replacement.permanent === recipient(),
            };
        }
        return { kind: ContinuousEffectKind.CheckOverride,
            allow: (event, _source, replacement) => event instanceof GameEvent_DestroyPermanent
                && (this.continuous ? event.effect?.ability.source === this.ability.source : event.effect?.ability === this.ability)
                && replacement instanceof GameEvent_RegeneratePermanent,
        };
    }
}
