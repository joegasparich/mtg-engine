import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { DamageRedirectionKind } from "@engine/effects/DamagePrevention";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { canReceiveDamage } from "@engine/events/GameEvent_DealDamage";
import { AbilityPart_RuleEffect } from "../AbilityPart_RuleEffect";

@RegisterAbilityPart
export class AbilityPart_Effect_RedirectDamage extends AbilityPart_RuleEffect {
    from: GrammarKey;
    to: GrammarKey;
    amount: number;
    sourcesFrom?: GrammarKey;
    protected rule(): ContinuousEffect | undefined {
        const { ability, from, to, sourcesFrom } = this;
        if (this.continuous) {
            // CR 611.3a, 614.9: Read the current selections as damage would be dealt.
            return { kind: ContinuousEffectKind.DamageEffect,
                rule: {
                    kind: DamageRedirectionKind.EveryHit,
                    get destination() {
                        const target = resolveAbilityGrammar(to, ability);
                        return canReceiveDamage(target) ? target : undefined;
                    },
                    matches: hit => hit.recipient === resolveAbilityGrammar(from, ability)
                        && (!sourcesFrom || ability.slate[sourcesFrom]?.includes(hit.source) === true),
                },
            };
        }
        const recipient = resolveAbilityGrammar(this.from, this.ability);
        const destination = resolveAbilityGrammar(this.to, this.ability);
        if (!canReceiveDamage(recipient) || !canReceiveDamage(destination)
            || !Number.isSafeInteger(this.amount) || this.amount <= 0)
            return;

        // 614.9 and 514.2: Redirect future damage to the new recipient until cleanup.
        return {
            kind: ContinuousEffectKind.DamageEffect,
            rule: { kind: DamageRedirectionKind.Points, recipient, destination, amount: this.amount },
        };
    }
}
