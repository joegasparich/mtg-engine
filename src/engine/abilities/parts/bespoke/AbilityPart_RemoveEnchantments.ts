import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { ResolutionPreview } from "@engine/abilities/ResolutionPreview";
import { CombatManager } from "@engine/CombatManager";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_ChangeCardZone,GameEvent_DestroyPermanent } from "@engine/events/GameEvent_ChangeCardZone";
import { game } from "@engine/Game";
import { Permanent } from "@engine/GameObject";
import type Player from "@engine/Player";
import { AttachmentSubtype,CardType } from "~/defs";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_RemoveEnchantments extends AbilityPart_Effect {
    private eligible(controller: Player) {
        return game.remainingPlayers.flatMap(player => player.battlefield.objects).filter(permanent => {
            if (permanent.hasType(CardType.Enchantment) && permanent.controller === controller) return true;
            if (!permanent.subtypes.includes(AttachmentSubtype.Aura)) return false;
            const host = permanent.attachedTo;
            return host instanceof Permanent && (host.controller === controller
                || (game.opponentsOf(controller).includes(host.controller) && CombatManager.isAttacking(host)));
        });
    }

    perform(effect: OneShotEffect) {
        const controller = this.ability.controller ?? this.ability.source.controller;
        if (!controller) return;

        const returning = this.eligible(controller).filter(permanent => permanent.owner === controller);
        if (returning.length)
            effect.performSimultaneous(returning.map(permanent => new GameEvent_ChangeCardZone(permanent, controller.hand)));
        // CR 608.2c: Evaluate the other enchantments and Auras after the first instruction.
        effect.continueResolution(() => {
            const remaining = this.eligible(controller).filter(permanent => !returning.includes(permanent));
            if (remaining.length) effect.performSimultaneous(remaining.map(permanent => new GameEvent_DestroyPermanent(permanent)));
        });
    }

    previewResolution(signal: string, preview: ResolutionPreview) {
        const controller = this.ability.controller ?? this.ability.source.controller;
        if (signal !== this.inSignal || !controller) return;
        const eligible = this.eligible(controller);
        // Earlier returns can change control or attachment eligibility. Preview only when there are no such moves.
        if (eligible.some(permanent => permanent.owner === controller)) return;
        for (const permanent of eligible) preview.destroy(permanent);
    }
}
