import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import type { Ability } from "@engine/abilities/Ability";
import { sourceRemainsTapped,watchActivationDuration } from "@engine/abilities/ActivationDuration";
import { EffectDuration } from "@engine/abilities/EffectDuration";
import type { ContinuousEffect } from "@engine/effects/EffectSystem";
import gameEventManager from "@engine/events/GameEventManager";
import { ZoneKind } from "@engine/Zone";
import { AbilityPart_ModeEffect } from "./AbilityPart_ModeEffect";

const lapsedTapDurations = new WeakSet<Ability>();

export abstract class AbilityPart_RuleEffect extends AbilityPart_ModeEffect {
    duration?: EffectDuration.UntilEndOfTurn | EffectDuration.WhileSourceTapped;
    private endRule?: () => void;
    private stopWatchingActivations?: () => void;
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
        if (!this.continuous && this.duration === EffectDuration.WhileSourceTapped && ability.source.zone?.kind === ZoneKind.Battlefield)
            this.stopWatchingActivations = watchActivationDuration(ability, sourceRemainsTapped, lapsedTapDurations);
    }

    cleanup() {
        this.endRule?.();
        this.endRule = undefined;
        this.stopWatchingActivations?.();
        this.stopWatchingActivations = undefined;
    }

    perform() {
        const rule = this.rule();
        if (!rule) return;
        if (this.duration === EffectDuration.UntilEndOfTurn)
            gameEventManager.startContinuousUntilEndOfTurn(this.ability, rule);
        else if (this.duration === EffectDuration.WhileSourceTapped) {
            const duration = sourceRemainsTapped(this.ability);
            if (lapsedTapDurations.has(this.ability)) return;
            const end = gameEventManager.effects.startContinuous(this.ability, rule);
            gameEventManager.effects.layers.watchDuration(duration, end);
        } else gameEventManager.effects.startContinuous(this.ability, rule);
    }
}
