import { AbilityPart_Landwalk } from "@engine/abilities/parts/AbilityPart_Landwalk";
import { AbilityPart_ContinuousEffect } from "@engine/abilities/parts/AbilityPart_ContinuousEffect";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_DeclareAttacker } from "@engine/events/GameEvent_CardInteractionChecks";
import { GameEvent_DrawCard } from "@engine/events/GameEvent_DrawCard";
import { OptionalDecision } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { game } from "@engine/Game";
import type Player from "@engine/Player";
import { StepIndex } from "@engine/Step";
import { type BasicLandType,Keyword } from "~/defs";

@RegisterAbilityPart
export class AbilityPart_IslandSanctuary extends AbilityPart_ContinuousEffect {
    landType: BasicLandType;

    protected getContinuousEffect(): ContinuousEffect {
        return {
            kind: ContinuousEffectKind.EventCheck,
            playerOrdered: check => {
                const draw = check.event;
                const player = this.ability.source.controller;
                if (!(draw instanceof GameEvent_DrawCard) || draw.player !== player
                    || game.currentStepIndex !== StepIndex.Draw || game.currentTurnPlayer() !== player) return;
                // CR 121.6: Each individual draw can be replaced.
                check.replace(undefined, {
                    player, label: `Skip the draw with ${this.ability.source.logName}`,
                    confirm: resume => game.requestOptionalChoice({
                        player, sourceName: this.ability.source.name, prompt: "Skip this draw to restrict who can attack you until your next turn?",
                        acceptLabel: "Skip draw", declineLabel: "Draw card",
                    }, decision => resume(decision === OptionalDecision.Accept)),
                    onApply: () => this.restrictAttacks(player),
                });
            },
        };
    }

    private restrictAttacks(player: Player) {
        // 508.1c, 611.2a: This restriction lasts until the player's next turn even if the source leaves.
        const landType = this.landType;
        const end = gameEventManager.effects.startContinuous(this.ability, {
            kind: ContinuousEffectKind.EventCheck,
            check: check => check.removeWhere(event => event instanceof GameEvent_DeclareAttacker
                && event.defender === player && !event.attacker.hasKeyword(Keyword.Flying)
                && !AbilityPart_Landwalk.hasLandwalk(event.attacker, landType)),
        });
        const stop = gameEventManager.records.on(GameRecordType.TurnStarted, () => {
            stop();
            end();
        }, { matches: record => record.player === player });
    }
}
