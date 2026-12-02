import type { GrammarKey } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_CheckAttachment } from "@engine/events/GameEvent_CardInteractionChecks";
import { GameEvent_CheckControlChange } from "@engine/events/GameEventManager";
import { Permanent } from "@engine/GameObject";
import { AttachmentSubtype } from "~/defs";
import { AbilityPart_ContinuousEffect } from "../AbilityPart_ContinuousEffect";

@RegisterAbilityPart
export class AbilityPart_GuardianBeast extends AbilityPart_ContinuousEffect {
    artifactsFrom: GrammarKey;

    protected getContinuousEffect(): ContinuousEffect | undefined {
        const { source } = this.ability;
        if (!(source instanceof Permanent)) return;

        return {
            kind: ContinuousEffectKind.EventCheck,
            check: check => check.removeWhere(event => {
                if (!(event instanceof GameEvent_CheckControlChange || event instanceof GameEvent_CheckAttachment)
                    || !source.abilities.includes(this.ability)) return false;
                const artifacts = this.ability.readSlateValues(this.artifactsFrom);
                if (event instanceof GameEvent_CheckControlChange)
                    return artifacts.includes(event.permanent);
                const { attachment,recipient } = event;
                // 701.3a and 704.5m: Prohibit a new Aura attachment while preserving existing ones.
                return artifacts.includes(recipient) && attachment.subtypes.includes(AttachmentSubtype.Aura)
                    && (!(attachment instanceof Permanent) || attachment.attachedTo !== recipient);
            }),
        };
    }
}
