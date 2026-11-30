import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CombatManager } from "@engine/CombatManager";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_BecomeBlocked } from "@engine/events/GameEvent_BecomeBlocked";
import { CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager from "@engine/events/GameEventManager";
import { RulesEventType } from "@engine/events/RulesEvent";
import { game } from "@engine/Game";
import { Permanent } from "@engine/GameObject";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_FalseOrders extends AbilityPart_Effect {
    blocker: GrammarKey;

    perform(effect: OneShotEffect) {
        const blocker = resolveAbilityGrammar(this.blocker, this.ability);
        if (!(blocker instanceof Permanent)) return;

        const otherBlocks = new Set(gameEventManager.rules.eventsThisTurn(RulesEventType.BecomesBlockedBy)
            .filter(event => event.combatNumber === CombatManager.combatNumber && event.blocker !== blocker)
            .map(event => event.attacker));
        for (const [currentBlocker, attacker] of CombatManager.blockRelationships()) {
            if (currentBlocker === blocker && !otherBlocks.has(attacker))
                CombatManager.markUnblocked(attacker);
        }
        CombatManager.removeFromCombat(blocker);

        // 509.1a–b, 509.3b: This effect creates a block after declaration, even with a tapped creature.
        const attackers = [...CombatManager.attackingCreatures.keys()];
        if (!attackers.length) return;
        game.requestResolutionChoice({
            player: this.ability.controller ?? this.ability.source.controller, sourceName: this.ability.source.name,
            prompt: `Choose an attacker for ${blocker.name} to block, or confirm without choosing one.`,
            options: attackers, minCount: 0, count: 1, visibility: CardChoiceVisibility.Public, earlierChoices: [],
        }, ([attacker]) => {
            if (attacker instanceof Permanent)
                effect.performImmediate(new GameEvent_BecomeBlocked(attacker, blocker));
        }, attacker => attacker instanceof Permanent && CombatManager.attackingCreatures.has(attacker));
    }
}
