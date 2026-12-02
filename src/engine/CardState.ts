import { CardKind } from "@engine/Card";
import { CombatManager } from "@engine/CombatManager";
import { GameEvent_SacrificePermanent } from "@engine/events/GameEvent_ChangeCardZone";
import gameEventManager from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import { type CardObject,Permanent } from "@engine/GameObject";
import { ManaUtility } from "@engine/mana";
import { Battlefield } from "@engine/Zone";
import { AttachmentSubtype } from "~/defs";

// Keep contextual checks lazy for live predicates, especially during continuous-effect evaluation.
export function readCardState(card: CardObject, manaValue?: number) {
    const { name, types, supertypes, subtypes, colours, controller, cost, abilities, power, toughness } = card.characteristics;
    const permanent = card instanceof Permanent ? card : undefined;
    return {
        id: card.id, name, types, supertypes, subtypes, colours, controller, power, toughness, baseSubtypes: card.baseSubtypes,
        token: card.card.kind === CardKind.Token,
        onBattlefield: card.zone instanceof Battlefield,
        get manaValue() { return manaValue ?? ManaUtility.getManaValue(cost); },
        get hasManaAbility() { return abilities.some(ability => ability.def.isManaAbility); },
        get keywords() { return abilities.flatMap(ability => ability.def.keyword ? [ability.def.keyword] : []); },
        get attackedThisTurn() { return permanent?.attackedThisTurn; },
        get controlledSinceTurnStart() { return permanent?.controlledSinceTurnStart; },
        get tapped() { return permanent?.tapped; },
        // CR 303.4b: An enchanted object has an Aura attached to it.
        get enchanted() {
            return !!permanent && !!game?.players.some(player => player.battlefield.objects.some(aura =>
                aura.attachedTo === permanent && aura.subtypes.includes(AttachmentSubtype.Aura)));
        },
        get attacking() { return permanent && CombatManager.isAttacking(permanent); },
        get blocking() { return permanent && CombatManager.isBlocking(permanent); },
        get unblocked() { return permanent && CombatManager.isUnblocked(permanent); },
        get canBeSacrificed() {
            return !!permanent && this.onBattlefield
                && gameEventManager.checkEvent(new GameEvent_SacrificePermanent(controller, permanent));
        },
    };
}

export type CardState = Readonly<ReturnType<typeof readCardState>>;

export function snapshotCardState(card: CardObject): CardState {
    const state = readCardState(card);
    return { ...state, types: [...state.types], supertypes: [...state.supertypes], subtypes: [...state.subtypes],
        baseSubtypes: [...state.baseSubtypes], colours: new Set(state.colours) };
}
