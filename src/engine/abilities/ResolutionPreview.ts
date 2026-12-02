import { copyAbilityForResolution,HardcodedSignals } from "@engine/abilities";
import { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_DestroyPermanent } from "@engine/events/GameEvent_ChangeCardZone";
import gameEventManager from "@engine/events/GameEventManager";
import type { Permanent,Spell } from "@engine/GameObject";
import { Battlefield } from "@engine/Zone";

export interface ResolutionPreview {
    destroy(permanent: Permanent, options?: { readonly canRegenerate?: boolean }): boolean;
    fireSignal(signal: string): void;
    preventRegeneration(): void;
}

export function previewSpellDestruction(spell: Spell): ReadonlySet<Permanent> {
    const destroyed = new Set<Permanent>();
    const abilities = spell.abilities.map(ability => copyAbilityForResolution(ability, spell.controller, {}));
    const targeter = abilities.find(ability => !ability.activatable && !ability.triggered && ability.targeter)?.targeter;
    // CR 608.2b: Resolve only the spell's chosen mode and only against its currently legal targets.
    if (targeter && !targeter.applyLegalTargets(spell.targets, spell.targetDivision)) return destroyed;

    for (const ability of abilities) {
        let preventsRegeneration = false;
        const preview: ResolutionPreview = {
            destroy: (permanent, options) => {
                if (!(permanent.zone instanceof Battlefield) || destroyed.has(permanent)) return false;
                const event = new GameEvent_DestroyPermanent(permanent, preventsRegeneration ? { canRegenerate: false } : options);
                event.effect = new OneShotEffect(ability, gameEventManager);
                if (!gameEventManager.wouldPerformUnchanged(event)) return false;
                destroyed.add(permanent);
                return true;
            },
            fireSignal: signal => {
                for (const part of ability.parts) part.previewResolution?.(signal, preview);
            },
            preventRegeneration: () => { preventsRegeneration = true; },
        };
        // A preview traverses only opted-in, deterministic instructions. It never queues events or changes zones.
        preview.fireSignal(HardcodedSignals.SpellResolve);
    }
    return destroyed;
}
