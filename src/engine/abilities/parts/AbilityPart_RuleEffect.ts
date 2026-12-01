import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import type { Ability } from "@engine/abilities/Ability";
import { EffectDuration } from "@engine/abilities/EffectDuration";
import type { ContinuousEffect } from "@engine/effects/EffectSystem";
import gameEventManager from "@engine/events/GameEventManager";
import { ZoneKind } from "@engine/Zone";
import { AbilityPart_ModeEffect } from "./AbilityPart_ModeEffect";

export abstract class AbilityPart_RuleEffect extends AbilityPart_ModeEffect {
    duration?: EffectDuration.UntilEndOfTurn;
    private endRule?: () => void;
    protected get activeZone(): ZoneKind { return ZoneKind.Battlefield; }

    protected reference(key: GrammarKey): () => unknown {
        if (this.continuous) return () => resolveAbilityGrammar(key, this.ability);
        const value = resolveAbilityGrammar(key, this.ability);
        return () => value;
    }

    protected abstract rule(): ContinuousEffect | undefined;

    setup(ability: Ability) {
        super.setup(ability);
        if (this.continuous && ability.source.zone?.kind === this.activeZone) {
            const rule = this.rule();
            if (rule) this.endRule ??= gameEventManager.effects.startContinuous(ability, rule);
        }
    }

    cleanup() {
        this.endRule?.();
        this.endRule = undefined;
    }

    perform() {
        const rule = this.rule();
        if (!rule) return;
        if (this.duration === EffectDuration.UntilEndOfTurn)
            gameEventManager.startContinuousUntilEndOfTurn(this.ability, rule);
        else gameEventManager.effects.startContinuous(this.ability, rule);
    }
}
