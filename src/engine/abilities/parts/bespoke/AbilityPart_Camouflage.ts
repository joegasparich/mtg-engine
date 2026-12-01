import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CombatManager } from "@engine/CombatManager";
import { ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_BeginBlockerDeclaration } from "@engine/events/GameEvent_BeginBlockerDeclaration";
import { CardChoiceVisibility,type PublicCardSelection } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager,{ GameEvent,GameEventType } from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import { Permanent } from "@engine/GameObject";
import { shuffleArray } from "@utility/arrayUtility";
import { CardType } from "~/defs";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Camouflage extends AbilityPart_Effect {
    perform() {
        const sourceName = this.ability.source.name;
        gameEventManager.startContinuousUntilEndOfTurn(this.ability, {
            kind: ContinuousEffectKind.EventCheck,
            beforeCommit: true,
            check: check => {
                for (const event of check.events) {
                    if (event instanceof GameEvent_BeginBlockerDeclaration)
                        check.replace(event, new ChooseBlockingPiles(sourceName));
                }
            },
        });
    }
}

class ChooseBlockingPiles extends GameEvent {
    type = GameEventType.Log;
    label = "Choose blocking piles";

    constructor(readonly sourceName: string) { super(); }

    perform(): boolean {
        const attacks = Map.groupBy([...CombatManager.attackingCreatures.keys()], attacker => CombatManager.attackingCreatures.get(attacker));
        const active = game.currentTurnPlayer();
        const turnOrder = [...game.players.slice(active.id + 1), ...game.players.slice(0, active.id)];
        const defenders = turnOrder.filter(player => attacks.has(player));
        const groups: { attackers: Permanent[]; piles: Permanent[][] }[] = [];
        const earlierChoices: PublicCardSelection[] = [];

        const chooseForDefender = (index: number) => {
            if (index === defenders.length) {
                // Fix every pile before revealing any random assignment.
                for (const { attackers, piles } of groups) {
                    shuffleArray(attackers);
                    piles.forEach((pile, i) => {
                        for (const blocker of pile) CombatManager.assignBlock(blocker, attackers[i]);
                    });
                }
                CombatManager.confirmBlocks();
                return;
            }
            const player = defenders[index];
            const attackers = attacks.get(player);
            const piles: Permanent[][] = [];
            groups.push({ attackers, piles });
            // CR 700.3a,d: Empty piles are legal. Extra blocking capacity allows repeated membership.
            const remaining = new Map(player.battlefield.objects.filter(card => card.hasType(CardType.Creature))
                .map(card => [card, Math.max(1, CombatManager.blockLimit(card))]));
            const choosePile = () => {
                const options = [...remaining.keys()];
                if (piles.length === attackers.length || !options.length)
                    return chooseForDefender(index + 1);

                const label = `Pile ${piles.length + 1}`;
                game.requestResolutionChoice({
                    player, sourceName: this.sourceName, prompt: `Choose creatures for ${label} of ${attackers.length}. You may leave it empty.`,
                    options, minCount: 0, count: options.length, visibility: CardChoiceVisibility.Public, earlierChoices: [...earlierChoices],
                }, cards => {
                    const pile = cards.filter((card): card is Permanent => card instanceof Permanent);
                    for (const blocker of pile) {
                        const allowance = remaining.get(blocker) - 1;
                        if (allowance) remaining.set(blocker, allowance);
                        else remaining.delete(blocker);
                    }
                    piles.push(pile);
                    earlierChoices.push({ player, label, cards: pile });
                    choosePile();
                });
            };
            choosePile();
        };
        chooseForDefender(0);
        return true;
    }
}
