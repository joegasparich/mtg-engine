import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { createDelayedAbility } from "@engine/abilities/createDelayedAbility";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { CounterKind } from "@engine/Counters";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_ChangeCardZone } from "@engine/events/GameEvent_ChangeCardZone";
import { game } from "@engine/Game";
import { type CardObject,Permanent } from "@engine/GameObject";
import { Battlefield } from "@engine/Zone";
import { AttachmentSubtype,CardType } from "~/defs";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

type ExiledCards = { creature: CardObject; auras: readonly CardObject[]; counters: ReadonlyMap<CounterKind, number> };

@RegisterAbilityPart
export class AbilityPart_TawnosCoffin extends AbilityPart_Effect {
    creatureFrom: GrammarKey;
    returnFrom?: GrammarKey;

    perform(effect: OneShotEffect) {
        const { ability } = this;
        if (this.returnFrom) return this.returnCards(effect, ability.slate[this.returnFrom]?.[0] as ExiledCards);

        const creature = resolveAbilityGrammar(this.creatureFrom, ability);
        if (!(creature instanceof Permanent) || !(creature.zone instanceof Battlefield)) return;
        const counters = new Map(creature.counters);
        const enchantments = game.remainingPlayers.flatMap(player => player.battlefield.objects)
            .filter(aura => aura.attachedTo === creature && aura.subtypes.includes(AttachmentSubtype.Aura));
        const [move, ...auras] = [creature, ...enchantments].map(card => new GameEvent_ChangeCardZone(card, game.exile));
        effect.performSimultaneous([move, ...auras]);
        effect.continueResolution(() => {
            if (!move.newObject || !(ability.source.zone instanceof Battlefield)) return;
            const linked: ExiledCards = { creature: move.newObject,
                auras: auras.flatMap(aura => aura.newObject ? [aura.newObject] : []), counters };
            // CR 603.7a, 607.2a: Each resolution creates one delayed trigger for its own exiled cards.
            createDelayedAbility(ability, {
                initialSlate: { EXILED_CARDS: [linked] },
                parts: {
                    AbilityPart_Trigger_UntapsOrLeaves: {},
                    AbilityPart_TawnosCoffin: { returnFrom: "EXILED_CARDS" },
                },
            });
        });
    }

    private returnCards(effect: OneShotEffect, { creature, auras, counters }: ExiledCards) {
        if (creature.zone !== game.exile || creature.hasType(CardType.Instant) || creature.hasType(CardType.Sorcery)) return;
        const entry = new GameEvent_ChangeCardZone(creature, creature.owner.battlefield,
            { controller: creature.owner, entersTapped: true, entryCounters: counters });
        effect.emit(entry);
        effect.continueResolution(() => {
            const target = entry.newObject;
            if (!(target instanceof Permanent) || !(target.zone instanceof Battlefield)) return;
            const returns = auras.filter(aura => aura.zone === game.exile && aura.canAttachTo(target))
                .map(aura => new GameEvent_ChangeCardZone(aura, aura.owner.battlefield, { controller: aura.owner, attachedTo: target }));
            if (returns.length) effect.performSimultaneous(returns);
        });
    }
}
