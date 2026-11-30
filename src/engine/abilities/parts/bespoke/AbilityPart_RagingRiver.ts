import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CombatManager } from "@engine/CombatManager";
import { ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_DeclareBlocker } from "@engine/events/GameEvent_CardInteractionChecks";
import { type CardChoice,CardChoiceVisibility,type PublicCardSelection } from "@engine/events/GameEvent_ResolutionChoice";
import type { GameEvent_StepEnd } from "@engine/events/GameEvent_Step";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import type { CardObject,Permanent } from "@engine/GameObject";
import { StepIndex } from "@engine/Step";
import { CardType,Keyword } from "~/defs";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

enum RiverSide {
    Left = "Left",
    Right = "Right",
}

@RegisterAbilityPart
export class AbilityPart_RagingRiver extends AbilityPart_Effect {
    perform() {
        const { ability } = this;
        const player = ability.controller;
        // 101.4, 506.2: Defenders make their piles in turn order before the attacker chooses.
        const defending = new Set([CombatManager.defendingPlayer, ...CombatManager.attackingCreatures.values()]);
        const defenders = [...game.players.slice(player.id + 1), ...game.players.slice(0, player.id)]
            .filter(opponent => defending.has(opponent));
        const piles = new Map<Permanent, RiverSide>();
        const earlierChoices: PublicCardSelection[] = [];
        const details = {
            sourceName: ability.source.name, minCount: 0, visibility: CardChoiceVisibility.Public,
        } as const;

        const chooseAttackers = () => {
            const attackers = [...CombatManager.attackingCreatures.keys()].filter(attacker => attacker.controller === player);
            if (!attackers.length) return;
            this.chooseSides({
                ...details, player, options: attackers, count: attackers.length, earlierChoices,
                prompt: "Select the attackers going left. The remaining attackers go right.",
            }, sides => {
                const end = gameEventManager.effects.startContinuous(ability, {
                    kind: ContinuousEffectKind.EventCheck,
                    // 509.1b: Piles are fixed, but check flying when the block is declared.
                    check: check => check.removeWhere(event => event instanceof GameEvent_DeclareBlocker
                        && sides.has(event.attacker) && !event.blocker.hasKeyword(Keyword.Flying)
                        && piles.get(event.blocker) !== sides.get(event.attacker)),
                });
                gameEventManager.onGamePerformed<GameEvent_StepEnd>(GameEventType.StepEnd, end, {
                    once: true, matches: event => event.stepIndex === StepIndex.EndOfCombat,
                });
            });
        };

        const chooseDefender = (index: number) => {
            if (index === defenders.length) return chooseAttackers();
            const defender = defenders[index];
            const creatures = defender.battlefield.objects.filter(card => card.hasType(CardType.Creature) && !card.hasKeyword(Keyword.Flying));
            if (!creatures.length) return chooseDefender(index + 1);
            this.chooseSides({
                ...details, player: defender, options: creatures, count: creatures.length, earlierChoices: [...earlierChoices],
                prompt: "Select creatures for the left pile. The remaining creatures go in the right pile.",
            }, sides => {
                for (const [creature, side] of sides) piles.set(creature, side);
                for (const side of [RiverSide.Left, RiverSide.Right])
                    earlierChoices.push({ player: defender, label: side, cards: creatures.filter(card => sides.get(card) === side) });
                chooseDefender(index + 1);
            });
        };
        chooseDefender(0);
    }

    private chooseSides(choice: CardChoice & { options: readonly Permanent[] },
        confirm: (sides: ReadonlyMap<Permanent, RiverSide>) => void) {
        const assign = (left: readonly CardObject[]) => {
            // 700.3a,d: Each creature goes in exactly one pile. Either pile may be empty.
            const selected = new Set(left);
            const sides = new Map<Permanent, RiverSide>();
            for (const card of choice.options) sides.set(card, selected.has(card) ? RiverSide.Left : RiverSide.Right);
            CombatManager.setLabels(choice, sides);
            return sides;
        };
        game.requestResolutionChoice({ ...choice, preview: assign }, left => confirm(assign(left)));
    }
}
