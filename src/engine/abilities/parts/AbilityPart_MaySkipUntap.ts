import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import gameEventManager from "@engine/events/GameEventManager";
import { OptionalDecision } from "@engine/events/GameEvent_ResolutionChoice";
import { GameEvent_UntapCard } from "@engine/events/GameEvent_UntapCard";
import { GameEvent_UntapForTurn } from "@engine/events/GameEvent_UntapForTurn";
import { game } from "@engine/Game";
import { Permanent } from "@engine/GameObject";
import { AbilityPart_ContinuousEffect } from "./AbilityPart_ContinuousEffect";

@RegisterAbilityPart
export class AbilityPart_MaySkipUntap extends AbilityPart_ContinuousEffect {
    protected getContinuousEffect(): ContinuousEffect {
        const { source } = this.ability;
        return { kind: ContinuousEffectKind.EventCheck, playerOrdered: check => {
            const untap = check.event;
            if (!(source instanceof Permanent) || !(untap instanceof GameEvent_UntapForTurn)
                || !untap.tappedPermanents.includes(source) || !gameEventManager.checkEvent(new GameEvent_UntapCard(source)))
                return;
            // CR 502.3: Decide which permanents to keep tapped before untapping the rest together.
            check.replace(untap, {
                player: untap.player, label: `Keep ${source.logName} tapped`,
                confirm: resume => game.requestOptionalChoice({
                    player: untap.player, sourceName: source.name, prompt: `Keep ${source.name} tapped?`,
                    acceptLabel: "Keep tapped", declineLabel: "Untap",
                }, decision => resume(decision === OptionalDecision.Accept)),
                onApply: () => { untap.candidates = untap.candidates.filter(card => card !== source); },
            });
        } };
    }
}
