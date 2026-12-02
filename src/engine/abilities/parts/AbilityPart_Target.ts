import { CombatManager } from "@engine/CombatManager";
import type { PlayInstruction } from "@engine/CastingCost";
import playerActionManager,{ type ActionTarget,getTargetTypeKey,TargetTypeKeys } from "@engine/actions/PlayerActionManager";
import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { chooseOpponent,selectPlayers } from "@engine/abilities/PlayerSelection";
import { getSelectionZones } from "@engine/abilities/ZoneSelection";
import { GameEvent_CheckTarget } from "@engine/events/GameEvent_CardInteractionChecks";
import { ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import { CardObject,Permanent,Spell } from "@engine/GameObject";
import { ManaUtility } from "@engine/mana";
import { targetName } from "@engine/PlayerObservation";
import Player from "@engine/Player";
import { ZoneKind } from "@engine/Zone";
import type { CardPredicate } from "~/defs";
import { AbilityPart } from "./AbilityPart";

// 400.2: Hand and library are hidden zones.
export type TargetZone = ZoneKind.Battlefield | ZoneKind.Stack | ZoneKind.Graveyard;

export enum TargetCount {
    Any = "Any",
}

export enum TargetChooser {
    Controller = "Controller",
    Opponent = "Opponent",
}

export type TargetConfig = {
    readonly saveAs: string;
    readonly chooser?: TargetChooser;
    readonly count?: number | GrammarKey;
    readonly validTargets?: readonly TargetTypeKeys[];
    readonly zone?: TargetZone;
    readonly zoneOf?: GrammarKey;
    readonly controlledBy?: GrammarKey;
    readonly controlledByDefendingPlayer?: boolean;
    readonly excludeSource?: boolean;
    readonly opponentsOf?: GrammarKey;
    readonly predicate?: CardPredicate;
    readonly attachedTo?: CardPredicate;
};

type TargetChoiceOptions = {
    required?: boolean;
    originalTargets?: readonly ActionTarget[];
    x?: number;
    canPayForCount?: (count: number) => boolean;
};

const targetTypesByZone: Record<TargetZone, () => readonly TargetTypeKeys[]> = {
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
    readonly targets: readonly TargetConfig[];

    private get variableTarget() {
        const variable = this.targets.filter(config => config.count === TargetCount.Any);
        // The stack stores targets in order, so only one group's count may be inferred from the total.
        if (variable.length > 1) throw new Error("Only one target configuration can choose any number of targets");
        return variable[0];
    }

    get requiredCount(): number {
        return this.targets.reduce((total, config) => total + this.countFor(config), 0);
    }

    protected countFor({ count = 1 }: TargetConfig): number {
        if (count === TargetCount.Any) return 0;
        const value = typeof count === "number" ? count : resolveAbilityGrammar(count, this.ability);
        // 107.3g: Before a spell's X is announced, its value outside the stack is zero.
        return typeof value === "number" ? value : 0;
    }

    private targetZones({ zone,zoneOf }: TargetConfig) {
        return Object.hasOwn(targetTypesByZone, zone) ? getSelectionZones(this.ability, { zone, zoneOf }) : [];
    }

    private *candidates(config: TargetConfig): Iterable<ActionTarget> {
        if (config.zone) {
            for (const zone of this.targetZones(config))
                yield* zone.objects;
        } else {
            for (const player of game.remainingPlayers) {
                yield player;
                yield* player.battlefield.objects;
            }
            yield* game.stack.objects;
        }
    }

    chooseTargets(player: Player, finish: (targets: readonly ActionTarget[]) => void,
        { required = false, originalTargets, x = this.ability.source.chosenX, canPayForCount = () => true }: TargetChoiceOptions = {}) {
        const { source } = this.ability;
        const withX = <T>(check: () => T) => source.withCastingX(x, check);
        const requiredCount = withX(() => this.requiredCount);
        const variable = this.variableTarget;
        const originals = originalTargets && withX(() => this.groupTargets(originalTargets));
        // 603.3d: A trigger with insufficient legal targets is removed before priority.
        if (originalTargets ? !originals : !withX(() => this.hasLegalTargets())) return;

        const chooseGroup = (index: number, chosen: readonly ActionTarget[], variableCount: number) => {
            const config = this.targets[index];
            if (!config) {
                if (canPayForCount(chosen.length)) finish(chosen);
                return;
            }
            const next = (group: readonly ActionTarget[]) => chooseGroup(index + 1, [...chosen, ...group], variableCount);
            const original = originals?.[index];
            const count = original?.length ?? (config === variable ? variableCount : withX(() => this.countFor(config)));
            if (count === 0) {
                next([]);
                return;
            }

            const canSelectTarget = (target: ActionTarget) => withX(() => this.canTargetWith(config, target));
            const candidates = () => this.candidates(config);

            // 707.10c: Keep each copied group's count. The copy's controller may reselect its targets.
            if (original && ![...candidates()].some(target =>
                canSelectTarget(target) && original.some(inherited => inherited !== target))) {
                next(original);
                return;
            }

            const rulesText = this.ability.getRulesText();
            const effect = chosen.length ? `${rulesText}\nEarlier targets: ${chosen.map(targetName).join(", ")}` : rulesText;
            const pick = (chooser: Player) => {
                playerActionManager.startTargeting(source, config.zone ? targetTypesByZone[config.zone]?.() ?? [] : config.validTargets ?? [],
                    count, targets => targets.length === count && withX(() => this.validateGroup(config, targets, original)),
                    next, config.zone, { player: chooser, required: required || chooser !== player, candidates,
                        canSelectTarget, originalTargets: original, effect });
            };
            // 602.2b and 601.2c: Choices proceed in text order before any costs are paid.
            if (config.chooser === TargetChooser.Opponent && !original)
                chooseOpponent(player, source.name, opponent => { if (opponent) pick(opponent); });
            else pick(player);
        };
        const begin = (count: number) => chooseGroup(0, [], count);
        if (originals || !variable) {
            if (canPayForCount(originalTargets?.length ?? requiredCount)) begin(0);
            return;
        }

        // 601.2c: Announce the number of targets before choosing any individual targets.
        const canPay = (count: number) => canPayForCount(requiredCount + count);
        let max = variable.chooser === TargetChooser.Opponent && !game.opponentsOf(player).length ? 0
            : withX(() => [...this.candidates(variable)].filter(target => this.canTargetWith(variable, target)).length);
        while (max > 0 && !canPay(max)) max--;
        if (max === 0) {
            if (canPay(0)) begin(0);
            return;
        }
        game.requestNumberChoice({ kind: ResolutionChoiceKind.TargetCount, player, sourceName: source.name, required, max }, begin, canPay);
    }

    hasLegalTargetMatching(matches: (target: ActionTarget) => boolean): boolean {
        return this.targets.some(config => [...this.candidates(config)].some(target => matches(target) && this.canTargetWith(config, target)));
    }

    hasLegalTargets(instruction?: PlayInstruction): boolean {
        if (!this.requiredCount) return true;
        const { source } = this.ability;
        if (source.chosenX === undefined && source.zone === source.owner.hand && source.variableManaSymbols > 0
            && this.targets.some(config => usesCastingX(config.predicate))) {
            // 601.2b–c: Every group must be legal for the same affordable X.
            const maxX = playerActionManager.maxAffordableX(source, source.owner, instruction);
            const values = new Set<number>();
            for (const config of this.targets)
                for (const target of this.candidates(config))
                    if (target instanceof CardObject) values.add(ManaUtility.getManaValue(target.cost));
            // Every X outside the candidate mana values gives the same equality results.
            let unmatchedX = 0;
            while (values.has(unmatchedX)) unmatchedX++;
            values.add(unmatchedX);
            return [...values].some(x => x <= maxX && (!instruction || playerActionManager.canPayForSpell(source, source.owner, x, instruction))
                && source.withCastingX(x, () => this.hasLegalTargets()));
        }

        return this.targets.every(config => {
            const required = this.countFor(config);
            if (required === 0) return true;
            if (config.chooser === TargetChooser.Opponent
                && !game.opponentsOf(this.ability.controller ?? this.ability.activator).length) return false;
            let legal = 0;
            for (const target of this.candidates(config))
                if (this.canTargetWith(config, target) && ++legal === required) return true;
            return false;
        });
    }

    private groupTargets(targets: readonly ActionTarget[]) {
        const extra = targets.length - this.requiredCount;
        const variable = this.variableTarget;
        if (extra < 0 || (extra > 0 && !variable)) return;
        let offset = 0;
        return this.targets.map(config => {
            const count = config === variable ? extra : this.countFor(config);
            const group = targets.slice(offset, offset + count);
            offset += count;
            return group;
        });
    }

    private validateGroup(config: TargetConfig, targets: readonly ActionTarget[], original?: readonly ActionTarget[]) {
        // 115.3: Distinctness applies within each instance of "target".
        // 115.7d–e: An unchanged target can be illegal in its original slot.
        return new Set(targets).size === targets.length
            && targets.every((target, index) => (original && target === original[index]) || this.canTargetWith(config, target));
    }

    validateTargets(targets: readonly ActionTarget[]): boolean {
        const groups = this.groupTargets(targets);
        return !!groups && this.targets.every((config, index) => this.validateGroup(config, groups[index]));
    }

    applyLegalTargets(targets: readonly ActionTarget[]): boolean {
        const groups = this.groupTargets(targets);
        if (!groups) return false;
        let legalCount = 0;
        for (const [index, config] of this.targets.entries()) {
            const legal = groups[index].filter(target => this.canTargetWith(config, target));
            this.ability.slate[config.saveAs] = legal;
            legalCount += legal.length;
        }
        // 608.2b: A spell or ability still resolves if at least one chosen target remains legal.
        return targets.length === 0 || legalCount > 0;
    }

    canTarget(target: ActionTarget): boolean {
        return this.targets.some(config => this.canTargetWith(config, target));
    }

    protected canTargetWith(config: TargetConfig, target: ActionTarget): boolean {
        if (config.excludeSource && target === this.ability.source) return false;
        if (config.opponentsOf) {
            const player = target instanceof Player ? target : target instanceof CardObject ? target.controller : undefined;
            if (!player || !selectPlayers(this.ability, { opponentsOf: config.opponentsOf }).includes(player)) return false;
        }
        // CR 802.2a: The choice of target identifies the defending player.
        if (config.controlledByDefendingPlayer && (!(target instanceof CardObject)
            || !CombatManager.defendingPlayers.includes(target.controller))) return false;
        if (config.controlledBy) {
            const controller = resolveAbilityGrammar(config.controlledBy, this.ability);
            if (!controller || !(target instanceof CardObject) || target.controller !== controller)
                return false;
        }
        if (config.zone) {
            // 109.2a and 608.2b: A card target must remain in the specified zone.
            if (!(target instanceof CardObject) || !this.targetZones(config).includes(target.zone))
                return false;
        } else {
            const targetType = getTargetTypeKey(target);
            if (targetType === TargetTypeKeys.None || !config.validTargets?.includes(targetType))
                return false;
            if (target instanceof Player) return true;
        }

        if (config.attachedTo) {
            const host = target instanceof Permanent ? target.attachedTo : undefined;
            if (host?.zone?.kind !== ZoneKind.Battlefield || !matchesCardPredicate(host, config.attachedTo))
                return false;
        }
        // 115.5: A spell on the stack can't target itself.
        return target instanceof CardObject && (!(target instanceof Spell) || target !== this.ability.source)
            && matchesCardPredicate(target, config.predicate) && gameEventManager.checkEvent(new GameEvent_CheckTarget(this.ability.source, target));
    }
}
