import { CombatManager } from "@engine/CombatManager";
import type { PlayInstruction } from "@engine/CastingCost";
import playerActionManager,{ type ActionTarget,getTargetTypeKey,TargetTypeKeys } from "@engine/actions/PlayerActionManager";
import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { chooseOpponent,selectPlayers } from "@engine/abilities/PlayerSelection";
import { getSelectionZones } from "@engine/abilities/ZoneSelection";
import { GameEvent_CheckTarget,TargetingSource } from "@engine/events/GameEvent_CardInteractionChecks";
import { ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { game } from "@engine/Game";
import { CardObject,Permanent,Spell,StackAbility } from "@engine/GameObject";
import { ManaUtility } from "@engine/mana";
import { targetName } from "@engine/PlayerObservation";
import Player from "@engine/Player";
import { ZoneKind } from "@engine/Zone";
import type { CardPredicate,CardType } from "~/defs";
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
    readonly chooser?: TargetChooser | GrammarKey;
    readonly count?: number | GrammarKey;
    readonly minimumCount?: number;
    readonly maximumCount?: number;
    readonly divideAmount?: number;
    readonly saveDivisionAs?: GrammarKey;
    readonly combatOpponentOf?: GrammarKey;
    readonly blockedByThisTurn?: GrammarKey;
    readonly validTargets?: readonly TargetTypeKeys[];
    readonly zone?: TargetZone;
    readonly zoneOf?: GrammarKey;
    readonly controlledBy?: GrammarKey;
    readonly ownedBy?: GrammarKey;
    readonly controlledByDefendingPlayer?: boolean;
    readonly excludeSource?: boolean;
    readonly opponentsOf?: GrammarKey;
    readonly predicate?: CardPredicate;
    readonly attachedTo?: CardPredicate;
    readonly notTargetedByOtherSource?: CardPredicate;
    readonly targetsControlledPermanent?: GrammarKey;
    readonly sharesTypeWith?: GrammarKey;
    readonly sharedTypes?: readonly CardType[];
};

type EarlierTargets = ReadonlyMap<GrammarKey, readonly ActionTarget[]>;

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

function divisions(total: number, count: number): number[][] {
    if (count < 1 || total < count) return [];
    if (count === 1) return [[total]];
    return Array.from({ length: total - count + 1 }, (_, index) => index + 1)
        .flatMap(amount => divisions(total - amount, count - 1).map(tail => [amount, ...tail]));
}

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

    private get divisionTarget() {
        return this.targets.find(config => config.divideAmount !== undefined);
    }

    chooseTargetDivision(player: Player, targets: readonly ActionTarget[], finish: (division?: readonly number[]) => void) {
        const config = this.divisionTarget;
        if (!config) { finish(); return; }
        const group = this.groupTargets(targets)?.[this.targets.indexOf(config)];
        if (!group) return;
        const options = divisions(config.divideAmount, group.length);
        if (options.length === 1) { finish(options[0]); return; }
        if (!options.length) return;
        const choice = {
            kind: ResolutionChoiceKind.Option as const, player, sourceName: this.ability.source.name,
            prompt: "Divide the damage among the chosen targets.",
            options: options.map(amounts => amounts.map((amount, index) => `${targetName(group[index])}: ${amount}`).join(", ")),
            submit: (actor: Player, index: number) => game.submitResolutionChoice(choice, actor,
                () => Number.isInteger(index) && !!options[index], () => finish(options[index])),
        };
        game.openResolutionChoice(choice);
    }

    validateTargetDivision(targets: readonly ActionTarget[], amounts?: readonly number[]): boolean {
        const config = this.divisionTarget;
        if (!config) return amounts === undefined;
        const group = this.groupTargets(targets)?.[this.targets.indexOf(config)];
        return !!group && amounts?.length === group.length
            && amounts.every(amount => Number.isSafeInteger(amount) && amount >= 1)
            && amounts.reduce((total, amount) => total + amount, 0) === config.divideAmount;
    }

    get requiredCount(): number {
        return this.targets.reduce((total, config) => total + this.countFor(config), 0);
    }

    protected countFor({ count = 1 }: TargetConfig): number {
        if (count === TargetCount.Any) return 0;
        const value = typeof count === "number" ? count : count === "THIS.chosenX" && this.ability.slate.X
            ? this.ability.slate.X[0] : resolveAbilityGrammar(count, this.ability);
        // 107.3g: Before a spell's X is announced, its value outside the stack is zero.
        return typeof value === "number" ? value : 0;
    }

    private targetZones({ zone,zoneOf }: TargetConfig, earlier?: EarlierTargets) {
        // A later target can be restricted to a zone belonging to an earlier player target.
        if (zoneOf && earlier?.has(zoneOf) && (zone === ZoneKind.Graveyard || zone === ZoneKind.Battlefield)) {
            const player = earlier.get(zoneOf)?.[0];
            return player instanceof Player && game.remainingPlayers.includes(player) ? [player[zone]] : [];
        }
        return Object.hasOwn(targetTypesByZone, zone) ? getSelectionZones(this.ability, { zone, zoneOf }) : [];
    }

    private *candidates(config: TargetConfig, earlier?: EarlierTargets): Iterable<ActionTarget> {
        if (config.zone) {
            for (const zone of this.targetZones(config, earlier))
                yield* zone.objects;
        } else {
            for (const player of game.remainingPlayers) {
                yield player;
                yield* player.battlefield.objects;
            }
            yield* game.stack.objects;
        }
    }

    private legalCount(config: TargetConfig, earlier?: EarlierTargets) {
        return [...this.candidates(config, earlier)].filter(target => this.canTargetWith(config, target, earlier)).length;
    }

    private chooser(config: TargetConfig, player: Player): Player | undefined {
        if (!config.chooser || config.chooser === TargetChooser.Controller) return player;
        const chooser = resolveAbilityGrammar(config.chooser, this.ability);
        return chooser instanceof Player ? chooser : undefined;
    }

    get maxTargetsForChosenX(): number {
        const groups = this.targets.filter(config => config.count === "THIS.chosenX");
        return Math.min(Infinity, ...groups.map(config => this.legalCount(config)));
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

        const chooseGroup = (index: number, earlier: EarlierTargets, variableCount: number) => {
            const config = this.targets[index];
            const chosen = [...earlier.values()].flat();
            if (!config) {
                if (canPayForCount(chosen.length)) finish(chosen);
                return;
            }
            const next = (group: readonly ActionTarget[]) =>
                chooseGroup(index + 1, new Map(earlier).set(config.saveAs, group), variableCount);
            const original = originals?.[index];
            const count = original?.length ?? (config === variable ? variableCount : withX(() => this.countFor(config)));
            if (count === 0) {
                next([]);
                return;
            }

            const canSelectTarget = (target: ActionTarget) => withX(() =>
                this.canTargetWith(config, target, earlier)
                && this.targets.filter(other => (other.sharesTypeWith ?? other.blockedByThisTurn) === config.saveAs).every(other =>
                    this.legalCount(other, new Map(earlier).set(config.saveAs, [target])) >= this.countFor(other))
                && (!variable || variable.zoneOf !== config.saveAs
                    || this.legalCount(variable, new Map(earlier).set(config.saveAs, [target])) >= variableCount));
            const candidates = () => this.candidates(config, earlier);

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
                    count, targets => targets.length === count && new Set(targets).size === count
                        && targets.every((target, slot) => target === original?.[slot] || canSelectTarget(target)),
                    next, config.zone, { player: chooser, required: required || chooser !== player, candidates,
                        canSelectTarget, originalTargets: original, effect });
            };
            // 602.2b and 601.2c: Choices proceed in text order before any costs are paid.
            if (config.chooser === TargetChooser.Opponent && !original)
                chooseOpponent(player, source.name, opponent => { if (opponent) pick(opponent); });
            else {
                const chooser = original ? player : this.chooser(config, player);
                if (chooser) pick(chooser);
            }
        };
        const begin = (count: number) => chooseGroup(0, new Map(), count);
        if (originals || !variable) {
            if (canPayForCount(originalTargets?.length ?? requiredCount)) begin(0);
            return;
        }

        // 601.2c: Announce the number of targets before choosing any individual targets.
        const canPay = (count: number) => canPayForCount(requiredCount + count);
        const scope = this.targets.find(config => config.saveAs === variable.zoneOf);
        let max = variable.chooser === TargetChooser.Opponent && !game.opponentsOf(player).length ? 0 : withX(() =>
            scope ? Math.max(0, ...[...this.candidates(scope)].filter(target => this.canTargetWith(scope, target))
                .map(target => this.legalCount(variable, new Map([[scope.saveAs, [target]]]))))
                : this.legalCount(variable));
        max = Math.min(variable.maximumCount ?? Infinity, max);
        const min = variable.minimumCount ?? 0;
        while (max >= min && !canPay(max)) max--;
        if (max <= min) {
            if (max === min) begin(min);
            return;
        }
        game.requestNumberChoice({ kind: ResolutionChoiceKind.TargetCount, player, sourceName: source.name, required, min, max }, begin, canPay);
    }

    hasLegalTargetMatching(matches: (target: ActionTarget) => boolean): boolean {
        return this.targets.some(config => [...this.candidates(config)].some(target => matches(target) && this.canTargetWith(config, target)));
    }

    hasLegalTargets(instruction?: PlayInstruction): boolean {
        if (!this.requiredCount && !this.variableTarget?.minimumCount) return true;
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
            const required = config.count === TargetCount.Any ? config.minimumCount ?? 0 : this.countFor(config);
            if (required === 0) return true;
            if (config.chooser === TargetChooser.Opponent
                && !game.opponentsOf(this.ability.controller ?? this.ability.activator).length) return false;
            const related = this.targets.find(other => other.saveAs === (config.sharesTypeWith ?? config.blockedByThisTurn));
            if (related) return [...this.candidates(related)].some(first => this.canTargetWith(related, first)
                && this.legalCount(config, new Map([[related.saveAs, [first]]])) >= required);
            let legal = 0;
            for (const target of this.candidates(config))
                if (this.canTargetWith(config, target) && ++legal === required) return true;
            return false;
        });
    }

    private groupTargets(targets: readonly ActionTarget[]) {
        const extra = targets.length - this.requiredCount;
        const variable = this.variableTarget;
        if (extra < (variable?.minimumCount ?? 0) || extra > (variable?.maximumCount ?? (variable ? Infinity : 0))) return;
        let offset = 0;
        return this.targets.map(config => {
            const count = config === variable ? extra : this.countFor(config);
            const group = targets.slice(offset, offset + count);
            offset += count;
            return group;
        });
    }

    validateTargets(targets: readonly ActionTarget[], x = this.ability.source.chosenX): boolean {
        return this.ability.source.withCastingX(x, () => this.validateTargetGroups(targets));
    }

    private validateTargetGroups(targets: readonly ActionTarget[]): boolean {
        const groups = this.groupTargets(targets);
        if (!groups) return false;
        const earlier = new Map<GrammarKey, readonly ActionTarget[]>();
        return this.targets.every((config, index) => {
            const group = groups[index];
            // 115.3: Distinctness applies within each instance of "target".
            const legal = new Set(group).size === group.length && group.every(target => this.canTargetWith(config, target, earlier));
            earlier.set(config.saveAs, group);
            return legal;
        });
    }

    applyLegalTargets(targets: readonly ActionTarget[], division?: readonly number[]): boolean {
        const groups = this.groupTargets(targets);
        if (!groups) return false;
        let legalCount = 0;
        const earlier = new Map<GrammarKey, readonly ActionTarget[]>();
        for (const [index, config] of this.targets.entries()) {
            const legal = groups[index].filter(target => this.canTargetWith(config, target, earlier));
            earlier.set(config.saveAs, groups[index]);
            this.ability.slate[config.saveAs] = legal;
            // CR 608.2b: Illegal targets lose their shares. Other targets retain the announced amounts.
            if (config.saveDivisionAs && division)
                this.ability.slate[config.saveDivisionAs] = legal.map(target => division[groups[index].indexOf(target)]);
            legalCount += legal.length;
        }
        // 608.2b: A spell or ability still resolves if at least one chosen target remains legal.
        return targets.length === 0 || legalCount > 0;
    }

    canTarget(target: ActionTarget): boolean {
        return this.targets.some(config => this.canTargetWith(config, target));
    }

    protected canTargetWith(config: TargetConfig, target: ActionTarget, earlier?: EarlierTargets): boolean {
        if (config.blockedByThisTurn) {
            const blocker = earlier?.get(config.blockedByThisTurn)?.[0];
            // CR 115.9: Use completed blocks from this turn, including those in an earlier combat.
            if (!blocker || !gameEventManager.records.thisTurn(GameRecordType.BecomesBlockedBy)
                .some(record => record.attacker === target && record.blocker === blocker)) return false;
        }
        if (config.sharesTypeWith) {
            const first = earlier?.get(config.sharesTypeWith)?.[0];
            if (!(target instanceof CardObject) || !(first instanceof CardObject)
                || !config.sharedTypes?.some(type => first.hasType(type) && target.hasType(type))) return false;
        }
        if (config.combatOpponentOf) {
            const creature = resolveAbilityGrammar(config.combatOpponentOf, this.ability);
            if (![...CombatManager.blockRelationships()].some(([blocker, attacker]) =>
                (blocker === creature && attacker === target) || (attacker === creature && blocker === target)))
                return false;
        }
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
        if (config.ownedBy && (!(target instanceof CardObject) || target.owner !== resolveAbilityGrammar(config.ownedBy, this.ability)))
            return false;
        if (config.notTargetedByOtherSource && game.stack.objects.some(object => object instanceof StackAbility
            && object.source !== this.ability.source && object.targets.includes(target)
            && matchesCardPredicate(object.source, config.notTargetedByOtherSource))) return false;
        if (config.zone) {
            // 109.2a and 608.2b: A card target must remain in the specified zone.
            if (!(target instanceof CardObject) || !this.targetZones(config, earlier).includes(target.zone))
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
        if (config.targetsControlledPermanent) {
            const controller = resolveAbilityGrammar(config.targetsControlledPermanent, this.ability);
            if (!(target instanceof Spell || target instanceof StackAbility) || !target.targets.some(chosen =>
                chosen instanceof Permanent && chosen.zone?.kind === ZoneKind.Battlefield && chosen.controller === controller)) return false;
        }
        // CR 602.2a and 605.3b: A nonmana activated ability on the stack is distinct from its source.
        if (target instanceof StackAbility)
            return matchesCardPredicate(target.source, config.predicate);
        // 115.5: A spell on the stack can't target itself.
        const kind = this.ability.activatable || this.ability.triggered ? TargetingSource.Ability : TargetingSource.Spell;
        return target instanceof CardObject && (!(target instanceof Spell) || target !== this.ability.source)
            && matchesCardPredicate(target, config.predicate)
            && gameEventManager.checkEvent(new GameEvent_CheckTarget(this.ability.source, target, kind, config.predicate));
    }
}
