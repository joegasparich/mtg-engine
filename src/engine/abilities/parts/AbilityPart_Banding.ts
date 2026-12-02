import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind,type EventCheck } from "@engine/effects/EffectSystem";
import { GameEvent_CheckAttackBand } from "@engine/events/GameEvent_CardInteractionChecks";
import { GameEvent_CheckCombatDamageAssignment } from "@engine/events/GameEvent_CombatDamageChoice";
import type { Permanent } from "@engine/GameObject";
import { type CardPredicate,Keyword } from "~/defs";
import { AbilityPart_ContinuousEffect } from "./AbilityPart_ContinuousEffect";

@RegisterAbilityPart
export class AbilityPart_Banding extends AbilityPart_ContinuousEffect {
    groupFrom?: string;

    private get group() { return this.ability.readSlateValues(this.groupFrom)[0] as CardPredicate | undefined; }

    protected getContinuousEffect(): ContinuousEffect {
        return { kind: ContinuousEffectKind.EventCheck, check: check => this.checkCombat(check) };
    }

    private checkCombat(check: EventCheck) {
        const creature = this.ability.source as Permanent;
        const group = this.groupFrom ? this.group : undefined;
        if (this.groupFrom ? !group || !matchesCardPredicate(creature, group) : !creature.hasKeyword(Keyword.Banding)) return;
        for (const event of check.events) {
            // CR 702.22c: A band has at most one member without ordinary banding, or all members match the special quality.
            if (event instanceof GameEvent_CheckAttackBand && event.members.has(creature)) {
                const members = [...event.members];
                event.allowed ||= group ? members.every(member => matchesCardPredicate(member, group))
                    : members.filter(member => !member.hasKeyword(Keyword.Banding)).length <= 1;
            }
            // CR 702.22j–k: Bands with other needs another participant of the same quality to assign damage.
            if (event instanceof GameEvent_CheckCombatDamageAssignment && event.recipients.includes(creature)
                && (!group || event.recipients.some(member => member !== creature && matchesCardPredicate(member, group))))
                event.player = creature.controller;
        }
    }
}
