import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { type ObjectSelection,selectObjects } from "@engine/abilities/ZoneSelection";
import { type CardPredicate,CardType } from "~/defs";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CombatManager } from "@engine/CombatManager";
import { Permanent,Spell } from "@engine/GameObject";
import { game } from "@engine/Game";
import { DamagePreventionKind } from "@engine/effects/DamagePrevention";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import type { DamageKind } from "@engine/events/GameEvent_DealDamage";
import { AbilityPart_RuleEffect } from "./AbilityPart_RuleEffect";

@RegisterAbilityPart
export class AbilityPart_PreventAllDamage extends AbilityPart_RuleEffect {
    damageKind?: DamageKind;
    source?: GrammarKey;
    sourcesFrom?: readonly GrammarKey[];
    sourcePredicate?: CardPredicate;
    recipientsFrom?: GrammarKey;
    recipientBlocksSource = false;
    targetingSpellOnly = false;
    targetedByInstruction = false;
    requires?: ObjectSelection;

    protected rule(): ContinuousEffect {
        const source = this.source && this.reference(this.source);
        const read = (key: GrammarKey) => this.ability.slate[key] ?? [resolveAbilityGrammar(key, this.ability)];
        const chosenRecipients = this.recipientsFrom && !this.continuous ? [...read(this.recipientsFrom)] : undefined;
        const chosenSources = this.sourcesFrom && !this.continuous
            ? this.sourcesFrom.flatMap(read) : undefined;
        return {
            kind: ContinuousEffectKind.DamageEffect,
            rule: {
                kind: DamagePreventionKind.EveryHit,
                matches: hit => (this.damageKind === undefined || hit.damageKind === this.damageKind)
                    && (!source || source() === hit.source)
                    && (!this.sourcesFrom || (chosenSources ?? this.sourcesFrom.flatMap(read)).includes(hit.source))
                    && (!this.sourcePredicate || matchesCardPredicate(hit.source, this.sourcePredicate))
                    && (!this.targetingSpellOnly || (hit.source instanceof Spell
                        && (hit.source.hasType(CardType.Instant) || hit.source.hasType(CardType.Sorcery))
                        && hit.source.targets.includes(hit.recipient)))
                    // CR 115.1: Inspect the spell or ability producing the damage, including when its source differs.
                    && (!this.targetedByInstruction || (!!hit.effect && !!game.stack.resolvingObject?.targets.includes(hit.recipient)))
                    && (!this.requires || selectObjects(this.ability, this.requires).length > 0)
                    && (!this.recipientBlocksSource || (hit.recipient instanceof Permanent && hit.source instanceof Permanent
                        && [...CombatManager.blockRelationships()].some(([blocker, attacker]) => blocker === hit.recipient && attacker === hit.source)))
                    && (!this.recipientsFrom || (chosenRecipients ?? read(this.recipientsFrom)).includes(hit.recipient)),
            },
        };
    }
}
