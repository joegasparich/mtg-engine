import type { PlayInstruction } from "@engine/CastingCost";
import playerActionManager,{ type ActionTarget,getTargetTypeKey,TargetTypeKeys } from "@engine/actions/PlayerActionManager";
import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { selectPlayers } from "@engine/abilities/PlayerSelection";
import { getSelectionZones } from "@engine/abilities/ZoneSelection";
import { GameEvent_CheckTarget } from "@engine/events/GameEvent_CardInteractionChecks";
import gameEventManager from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import { CardObject,Spell } from "@engine/GameObject";
import { ManaUtility } from "@engine/mana";
import Player from "@engine/Player";
import { ZoneKind } from "@engine/Zone";
import type { CardPredicate } from "~/defs";
import { AbilityPart } from "./AbilityPart";

// 400.2: Hand and library are hidden zones.
export type TargetZone = ZoneKind.Battlefield | ZoneKind.Stack | ZoneKind.Graveyard;

const getTargetTypesByZone: Record<TargetZone, () => readonly TargetTypeKeys[]> = {
    [ZoneKind.Battlefield]: () => [TargetTypeKeys.Permanent],
    [ZoneKind.Stack]: () => [TargetTypeKeys.Spell],
    [ZoneKind.Graveyard]: () => [],
};

function usesCastingX(predicate?: CardPredicate): boolean {
    return predicate?.manaValueEquals === "THIS.chosenX"
        || !!predicate?.anyOf?.some(usesCastingX) || !!predicate?.noneOf?.some(usesCastingX);
}

@RegisterAbilityPart
export class AbilityPart_Target extends AbilityPart {
    saveAs: string;
    validTargets: TargetTypeKeys[] = [];
    zone?: TargetZone;
    zoneOf?: GrammarKey;
    controlledBy?: GrammarKey;
    opponentsOf?: GrammarKey;
    count: number | GrammarKey = 1;
    predicate?: CardPredicate;

    get requiredCount(): number {
        const count = typeof this.count === "number" ? this.count : resolveAbilityGrammar(this.count, this.ability);
        // 107.3g: Before a spell's X is announced, its value outside the stack is zero.
        return typeof count === "number" ? count : 0;
    }

    get targetTypes(): readonly TargetTypeKeys[] {
        return this.zone ? getTargetTypesByZone[this.zone]?.() ?? [] : this.validTargets;
    }

    private get targetZones() {
        return Object.hasOwn(getTargetTypesByZone, this.zone)
            ? getSelectionZones(this.ability, { zone: this.zone, zoneOf: this.zoneOf }) : [];
    }

    private *candidates(): Iterable<ActionTarget> {
        if (this.zone) {
            for (const zone of this.targetZones)
                yield* zone.objects;
        } else {
            for (const player of game.players) {
                yield player;
                yield* player.battlefield.objects;
            }
            yield* game.stack.objects;
        }
    }

    chooseTriggerTargets(player: Player, finish: (targets: readonly ActionTarget[]) => void) {
        if (!this.requiredCount) {
            finish([]);
            return;
        }
        // 603.3d: A trigger with insufficient legal targets is removed before priority.
        if (!this.hasLegalTargets())
            return;

        playerActionManager.startTargeting(this.ability.source, this.targetTypes, this.requiredCount,
            targets => this.validateTargets(targets), finish, this.zone, {
                player, required: true, canSelectTarget: target => this.canTarget(target),
            });
    }

    hasLegalTargets(instruction?: PlayInstruction): boolean {
        const required = this.requiredCount;
        if (required === 0)
            return true;
        const source = this.ability.source;
        if (source.chosenX === undefined && source.zone === source.owner.hand && source.variableManaSymbols > 0
            && usesCastingX(this.predicate)) {
            // 601.2b–c: All targets must be legal for the same affordable X.
            const maxX = playerActionManager.maxAffordableX(source, source.owner, instruction);
            const values = new Set<number>();
            for (const target of this.candidates())
                if (target instanceof CardObject) values.add(ManaUtility.getManaValue(target.cost));
            // Every X outside the candidate mana values gives the same equality results, including inside noneOf.
            let unmatchedX = 0;
            while (values.has(unmatchedX)) unmatchedX++;
            values.add(unmatchedX);
            return [...values].some(x => x <= maxX && (!instruction || playerActionManager.canPayForSpell(source, source.owner, x, instruction)) && source.withCastingX(x, () => this.hasLegalTargets()));
        }
        let count = 0;
        for (const candidate of this.candidates()) {
            if (this.canTarget(candidate) && ++count === required)
                return true;
        }
        return false;
    }

    validateTargets(targets: readonly ActionTarget[]): boolean {
        return targets.length === this.requiredCount && new Set(targets).size === targets.length && targets.every(target => this.canTarget(target));
    }

    applyLegalTargets(targets: readonly ActionTarget[]): boolean {
        // 608.2b: A spell or ability still resolves if at least one chosen target remains legal.
        const legal = targets.filter(target => this.canTarget(target));
        this.ability.slate[this.saveAs] = legal;
        return targets.length === 0 || legal.length > 0;
    }

    canTarget(target: ActionTarget): boolean {
        if (this.controlledBy) {
            const controller = resolveAbilityGrammar(this.controlledBy, this.ability);
            if (!controller || !(target instanceof CardObject) || target.controller !== controller)
                return false;
        }
        if (this.zone) {
            // 109.2a and 608.2b: A card target must remain in the specified zone.
            if (!(target instanceof CardObject) || !this.targetZones.includes(target.zone))
                return false;
        } else {
            const targetType = getTargetTypeKey(target);
            if (targetType === TargetTypeKeys.None || !this.validTargets.includes(targetType))
                return false;
            if (target instanceof Player)
                return !this.opponentsOf || selectPlayers(this.ability, { opponentsOf: this.opponentsOf }).includes(target);
        }

        // 115.5: A spell on the stack can't target itself.
        return target instanceof CardObject && (!(target instanceof Spell) || target !== this.ability.source)
            && matchesCardPredicate(target, this.predicate)
            && gameEventManager.checkEvent(new GameEvent_CheckTarget(this.ability.source, target));
    }
}
