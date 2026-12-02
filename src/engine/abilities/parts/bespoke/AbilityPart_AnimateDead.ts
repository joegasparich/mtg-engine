import type { Ability } from "@engine/abilities/Ability";
import { createDelayedAbility } from "@engine/abilities/createDelayedAbility";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { statModifier } from "@engine/effects/PowerToughness";
import { GameEvent_AttachPermanent } from "@engine/events/GameEvent_AttachPermanent";
import { GameEvent_ChangeCardZone } from "@engine/events/GameEvent_ChangeCardZone";
import gameEventManager,{ type GameEvent } from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { game } from "@engine/Game";
import { CardObject,Permanent,type Spell } from "@engine/GameObject";
import { Battlefield,Graveyard,ZoneKind } from "@engine/Zone";
import { type AbilityDef,CardType } from "~/defs";
import { AbilityPart_AuraTarget } from "../AbilityPart_AuraTarget";
import type { TargetConfig } from "../AbilityPart_Target";

enum AnimateDeadSignal {
    Return = "RETURN",
}

const sacrificeWhenAuraLeaves: AbilityDef = {
    parts: {
        AbilityPart_Trigger_LeavesBattlefield: { subject: "THIS" },
        AbilityPart_Effect_SacrificePermanents: { permanentsFrom: "RETURNED", player: "RETURNED.controller" },
    },
};

@RegisterAbilityPart
export class AbilityPart_AnimateDead extends AbilityPart_AuraTarget {
    override readonly targets: readonly TargetConfig[] = [{ zone: ZoneKind.Graveyard, saveAs: "ENCHANTED" }];
    private stopListening?: () => void;

    // 400.7, 707.2: The changed enchant restriction belongs to this battlefield object.
    private static readonly returns = new WeakMap<Permanent, GameEvent_ChangeCardZone | undefined>();

    protected override countFor(config: TargetConfig) {
        // 115.1b,d: Only the Aura spell targets. Both triggers have a permanent as their source.
        return this.ability.source instanceof Permanent ? 0 : super.countFor(config);
    }

    canAttachTo(target: CardObject) {
        const { source } = this.ability;
        if (!target.hasType(CardType.Creature))
            return false;
        if (source instanceof Permanent && AbilityPart_AnimateDead.returns.has(source))
            return target.zone instanceof Battlefield && target === AbilityPart_AnimateDead.returns.get(source)?.newObject;
        return target.zone instanceof Graveyard;
    }

    resolvePermanentSpell(spell: Spell) {
        const target = this.ability.slate.ENCHANTED[0];
        // 608.3c: Enter attached to the graveyard card. Reanimation is a separate stack object.
        return target instanceof CardObject
            ? new GameEvent_ChangeCardZone(spell, spell.controller.battlefield, {
                attachedTo: target, illegalAttachmentDestination: spell.owner.graveyard,
            })
            : new GameEvent_ChangeCardZone(spell, spell.owner.graveyard);
    }

    setup(ability: Ability) {
        super.setup(ability);
        const { source } = ability;
        if (!(source instanceof Permanent && source.zone instanceof Battlefield))
            return;
        this.stopListening ??= gameEventManager.records.on(GameRecordType.ZoneChanged, event => {
            if (event.newObject === source)
                game.stack.abilityTriggered(source.controller, ability, AnimateDeadSignal.Return, {});
            if (event.oldObject === source.attachedTo)
                source.attachedTo = undefined;
        });
    }

    cleanup() {
        this.stopListening?.();
        this.stopListening = undefined;
    }

    checkState(actions: GameEvent[]) {
        const { source } = this.ability;
        // 704.5m: Failed reattachment puts the Aura into the graveyard after resolution.
        if (source instanceof Permanent && !source.hasLegalAttachment())
            actions.push(new GameEvent_ChangeCardZone(source, source.owner.graveyard));
    }

    layerEffect() {
        const { source } = this.ability;
        return {
            select: () => {
                const creature = source instanceof Permanent && source.attachedTo;
                return creature instanceof Permanent && creature.zone instanceof Battlefield && creature.hasType(CardType.Creature)
                    ? [creature] : [];
            },
            changes: [statModifier(() => [-1, 0])],
        };
    }

    onSignalFired(signal: string) {
        if (signal === AnimateDeadSignal.Return)
            gameEventManager.effects.resolveOneShot(this.ability, effect => this.returnCreature(effect));
    }

    private returnCreature(effect: OneShotEffect) {
        const { source, controller } = this.ability;
        // 603.4: The same Aura must still be on the battlefield as its enters trigger resolves.
        if (!(source instanceof Permanent && source.zone instanceof Battlefield))
            return;
        const card = source.attachedTo;
        const move = card?.zone instanceof Graveyard
            ? new GameEvent_ChangeCardZone(card, controller.battlefield, { controller }) : undefined;

        // 400.7j: Switch the restriction before the move, even if the return is prevented.
        AbilityPart_AnimateDead.returns.set(source, move);
        if (move)
            effect.emit(move);
        effect.continueResolution(() => {
            const returned = move?.newObject;
            if (returned instanceof Permanent)
                effect.performImmediate(new GameEvent_AttachPermanent(source, returned));

            // 603.7c: Remember the returned permanent even if the Aura failed to attach.
            this.ability.slate.RETURNED = returned instanceof Permanent ? [returned] : [];
            createDelayedAbility(this.ability, sacrificeWhenAuraLeaves, ["RETURNED"]);
        });
    }
}
