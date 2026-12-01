import { GameEvent_CheckManaSpending } from "@engine/events/GameEvent_CheckManaSpending";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { PlayerAction_PlayCard } from "@engine/actions/PlayerAction_PlayCard";
import { DamageReplacementKind } from "@engine/effects/DamagePrevention";
import { GameEvent_CheckCombatDamageAssignment } from "@engine/events/GameEvent_CombatDamageChoice";
import { GameEvent_TapCard } from "@engine/events/GameEvent_TapCard";
import { CardChoicePresentation,CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import { ContinuousEffectKind } from "@engine/effects/EffectSystem";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { game } from "@engine/Game";
import { type CardObject,Permanent,type Spell,StackAbility } from "@engine/GameObject";
import { ManaUtility } from "@engine/mana";
import { CardType } from "~/defs";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_IllusionaryMask extends AbilityPart_Effect {
    meetsCondition() {
        return game.canActAsSorcery(this.ability.activator);
    }

    perform() {
        const source = game.stack.resolvingObject;
        const spent = this.ability.slate.MANA_SPENT_ON_X;
        if (!(source instanceof StackAbility) || !ManaUtility.isAmount(spent)) return;
        const player = source.controller;
        const eligible = (card: CardObject) => card.zone === player.hand && card.hasType(CardType.Creature)
            && !!card.cost && GameEvent_CheckManaSpending.forPlayer(player).canPay(card.cost, [...spent]);
        const options = player.hand.objects.filter(eligible);
        if (!options.length) return;
        game.requestResolutionChoice({
            player, sourceName: source.source.name, prompt: "Choose a creature to cast face down, or decline.",
            options, count: 1, cancellable: true, presentation: CardChoicePresentation.SingleCardList,
            visibility: CardChoiceVisibility.Private,
        }, ([card]) => new PlayerAction_PlayCard(card, {
            source, card, faceDown: { description: `${source.source.name} · ${ManaUtility.formatAmount([...spent]) || "{0}"}` },
            allowManaSource: () => true, onCast: spell => this.follow(spell),
        }).perform(player), eligible);
    }

    private follow(spell: Spell) {
        // CR 400.7a: Only the permanent this particular spell becomes is affected.
        const stop = gameEventManager.records.on(GameRecordType.ZoneChanged, move => {
            if (move.oldObject !== spell) return;
            stop();
            if (move.cause.resolvesPermanentSpell && move.newObject instanceof Permanent)
                this.installReplacement(move.newObject);
        });
    }

    private installReplacement(permanent: Permanent) {
        const turnFaceUp = () => {
            permanent.faceDown = false;
        };
        const label = `Turn ${permanent.displayName} face up`;
        const stopActions = gameEventManager.effects.startContinuous(this.ability, {
            kind: ContinuousEffectKind.EventCheck, playerOrdered: check => {
                const { event } = check;
                if ((event instanceof GameEvent_TapCard && event.permanent === permanent)
                    || (event instanceof GameEvent_CheckCombatDamageAssignment && event.source === permanent))
                    check.replace(event, { player: permanent.controller, label, onApply: turnFaceUp });
            },
        });
        const stopDamage = gameEventManager.effects.startContinuous(this.ability, { kind: ContinuousEffectKind.DamageEffect, rule: {
            kind: DamageReplacementKind.BeforeDamage, label,
            matches: hit => permanent.faceDown && (hit.source === permanent || hit.recipient === permanent),
            apply: turnFaceUp,
        } });
        permanent.whileFaceDown(stopActions);
        permanent.whileFaceDown(stopDamage);
    }
}
