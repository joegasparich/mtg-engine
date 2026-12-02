import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_CheckAttachment } from "@engine/events/GameEvent_CardInteractionChecks";
import { AttachmentSubtype } from "~/defs";
import { AbilityPart_RuleEffect } from "./AbilityPart_RuleEffect";

@RegisterAbilityPart
export class AbilityPart_PreventEnchanting extends AbilityPart_RuleEffect {
    protected rule(): ContinuousEffect {
        return { kind: ContinuousEffectKind.EventCheck,
            check: check => check.removeWhere(event => event instanceof GameEvent_CheckAttachment
                && event.recipient === this.ability.source && event.attachment.subtypes.includes(AttachmentSubtype.Aura)),
        };
    }
}
