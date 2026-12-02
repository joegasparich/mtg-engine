import { RegisterAbilityPart } from "@engine/abilities/registry";
import { getObjectsFromSlateInZones } from "@engine/abilities/ZoneSelection";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_DeclareAttacker } from "@engine/events/GameEvent_CardInteractionChecks";
import { Battlefield } from "@engine/Zone";
import { Keyword } from "~/defs";
import { AbilityPart_RuleEffect } from "./AbilityPart_RuleEffect";

@RegisterAbilityPart
export class AbilityPart_CanAttackWithDefender extends AbilityPart_RuleEffect {
    permanentsFrom: string;

    protected rule(): ContinuousEffect {
        const recipients = () => getObjectsFromSlateInZones(this.ability, this.permanentsFrom, Battlefield);
        const chosen = this.continuous ? undefined : recipients();
        // 609.4: Treat the creature as though it lacked defender for this declaration only.
        return { kind: ContinuousEffectKind.CheckOverride,
            allow: (event, source) => source.keyword === Keyword.Defender && event instanceof GameEvent_DeclareAttacker
                && event.attacker === source.object && (chosen ?? recipients()).includes(event.attacker) };
    }
}
