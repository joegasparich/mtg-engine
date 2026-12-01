import { AbilityPart_ContinuousEffect } from "@engine/abilities/parts/AbilityPart_ContinuousEffect";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { OptionalDecision } from "@engine/events/GameEvent_ResolutionChoice";
import { GameEvent_BeginTurn } from "@engine/events/GameEvent_Step";
import { GameEvent_UntapCard } from "@engine/events/GameEvent_UntapCard";
import { game } from "@engine/Game";
import { Permanent } from "@engine/GameObject";

@RegisterAbilityPart
export class AbilityPart_TimeVault extends AbilityPart_ContinuousEffect {
    protected getContinuousEffect(): ContinuousEffect {
        return { kind: ContinuousEffectKind.EventCheck, playerOrdered: check => {
            const source = this.ability.source;
            const turn = check.event;
            if (!(source instanceof Permanent) || !source.tapped || !(turn instanceof GameEvent_BeginTurn)
                || turn.player !== source.controller) return;
            check.replace(undefined, {
                player: turn.player, label: `Untap ${source.logName}`,
                confirm: resume => game.requestOptionalChoice({
                    player: turn.player, sourceName: source.name, prompt: `Skip this turn to untap ${source.name}?`,
                    acceptLabel: "Skip turn", declineLabel: "Take turn",
                }, decision => resume(decision === OptionalDecision.Accept)),
                onApply: () => turn.skip(new GameEvent_UntapCard(source)),
            });
        } };
    }
}
