import type { PlayInstruction } from "@engine/CastingCost";
import type { ActionTarget } from "@engine/actions";
import type Card from "@engine/Card";
import { Ability,copyAbilityForResolution,makeAbility } from "@engine/abilities";
import { getBasicLandMana } from "@engine/abilities/BasicLandMana";
import type { AbilityPart_Target } from "@engine/abilities/parts/AbilityPart_Target";
import { CounterKind,CounterOperation,countersOn,counterStatEffects } from "@engine/Counters";
import { CombatManager } from "@engine/CombatManager";
import { GameEvent_ChangeCardZone,GameEvent_ChangeCounters,GameEvent_DestroyPermanent } from "@engine/events";
import { abilityGrant } from "@engine/effects/AbilityGrant";
import { change,faceDownCreature,Layer,type Characteristics,type LayerChange,type TimedEffect } from "@engine/effects/Layers";
import { GameEvent_CheckLandPlayLimit } from "@engine/events/GameEvent_CheckLandPlayLimit";
import { GameEvent_CheckTappedMana } from "@engine/events/GameEvent_CheckTappedMana";
import { GameEvent_CheckAttachment,GameEvent_CheckPlayCard,GameEvent_CheckSummoningSickness,SummoningSicknessAction } from "@engine/events/GameEvent_CardInteractionChecks";
import gameEventManager,{ type GameEvent,GameEvent_CheckControlChange } from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { game } from "@engine/Game";
import { ManaAmount,ManaColour,ManaCost,ManaUtility } from "@engine/mana";
import Player from "@engine/Player";
import { Battlefield,Zone } from "@engine/Zone";
import { removeItem } from "@utility/arrayUtility";
import { type AbilityDef,type CardColour,type CardDef,definitionColours,CardSupertype,CardType,Keyword } from "~/defs";
import { readWord,WordKind } from "~/rulesWords";

let idCounter = 0;

export abstract class GameObject {
    readonly id = idCounter++;
    protected currentZone?: Zone;
    private hasRetired = false;

    get physicalZone() { return this.currentZone; }
    get zone() { return this.physicalZone; }
    get phasedOut(): boolean { return false; }
    get retired() { return this.hasRetired; }

    enterZone(zone: Zone) {
        this.currentZone = zone;
    }

    captureBeforeLeaving?(): void;

    retire() {
        this.currentZone = undefined;
        this.hasRetired = true;
    }
}

export class CardObject extends GameObject {
    get controller(): Player | undefined { return this.characteristics.controller; }
    protected get initialController(): Player | undefined { return undefined; }
    get owner() { return this.card.owner; }
    get def() { return this.characteristics.definition; }
    get displayName() { return this.faceDown ? `Face-down creature #${this.faceDownInfo?.id ?? this.id}` : this.name; }
    get logName() { return this.faceDown ? this.displayName : `${this.name} (${this.id})`; }
    faceDownInfo?: { readonly id: number; readonly description: string };
    private readonly endFaceDownEffects = new Set<() => void>();
    whileFaceDown(stop: () => void) { this.endFaceDownEffects.add(stop); }
    private endFaceDown() {
        for (const stop of this.endFaceDownEffects) stop();
        this.endFaceDownEffects.clear();
    }
    private removeFaceDown?: () => void;
    get faceDown() { return !!this.removeFaceDown; }
    set faceDown(value: boolean) {
        if (value === this.faceDown) return;
        if (value) {
            const values = this.bindDefinition(faceDownCreature);
            this.removeFaceDown = this.addObjectEffect([change(Layer.FaceDown, () => [values] as const,
                (state, face) => Object.assign(state, face))]);
        } else {
            const remove = this.removeFaceDown;
            this.removeFaceDown = undefined;
            this.endFaceDown();
            remove();
            // CR 708.8: A permanent turns face up in place. A zone-change reveal is separate.
            if (this instanceof Permanent && this.zone instanceof Battlefield)
                gameEventManager.records.publish([{ type: GameRecordType.TurnedFaceUp, permanent: this }], []);
        }
    }

    // CR 708.4: Check the proposed spell with its stack characteristics while the card is still in hand.
    proposedSpell(instruction?: PlayInstruction) {
        if (!instruction?.faceDown) return this;
        return new Spell(this.card, this.owner, [], 0, undefined, undefined, true);
    }
    get resolvedDamageSource(): Permanent | undefined { return undefined; }

    timestamp = 0;
    private readonly localEffects = new Set<TimedEffect & { followsResolution?: boolean }>();
    get counters() { return countersOn(this); }
    get objectEffects(): Iterable<TimedEffect> {
        const counters = counterStatEffects(this);
        return counters ? [...this.localEffects, ...counters] : this.localEffects;
    }
    private readonly printed: Characteristics;
    protected copiedValues?: Characteristics;
    private get baseValues() { return this.copiedValues ?? this.printed; }
    private lastKnown?: Readonly<Characteristics>;
    private spellModeAbilities?: Map<number, readonly Ability[]>;
    private readonly activeAbilities = new Set<Ability>();
    private readonly basicLandAbilities = new Map<AbilityDef, Ability>();

    constructor(readonly card: Card, chosenMode?: number, private announcedX?: number) {
        super();
        this.printed = this.bindDefinition(card.def);
        if (chosenMode !== undefined)
            this.printed.abilities = [...this.printed.abilities, ...this.getSpellModeAbilities(chosenMode)];
    }

    get chosenX() { return this.announcedX; }

    // 601.2b–c: Check a proposed cast with its own X before the spell enters the stack.
    withCastingX<T>(x: number, check: () => T): T {
        const previous = this.announcedX;
        if (previous === x) return check();
        this.announcedX = x;
        gameEventManager.effects.layers.invalidateSnapshots();
        try {
            return check();
        } finally {
            this.announcedX = previous;
            gameEventManager.effects.layers.invalidateSnapshots();
        }
    }

    createAbility(def: AbilityDef, grantedBy?: CardObject) { return makeAbility(def, this, grantedBy); }

    bindDefinition(def: Readonly<CardDef>): Characteristics {
        const cost = def.cost ? [...ManaUtility.parseManaString<ManaCost>(def.cost)] as ManaCost : undefined;
        const colours = new Set(definitionColours(def));
        return { wordReplacements: [], definition: def, name: def.name, types: def.types,
            supertypes: def.supertypes ?? [], subtypes: def.subtypes ?? [], cost,
            colours, baseColours: colours,
            power: def.power, toughness: def.toughness, basePower: def.power, baseToughness: def.toughness,
            abilities: (def.abilities ?? []).map(ability => this.createAbility(ability)) };
    }

    startingCharacteristics(): Characteristics { return { ...this.printed, controller: this.initialController }; }
    get characteristics(): Readonly<Characteristics> {
        return this.retired && this.lastKnown ? this.lastKnown : gameEventManager.effects.layers.read(this);
    }

    captureBeforeLeaving() { this.lastKnown = this.characteristics; }
    get name() { return this.characteristics.name; }
    get cost() { return this.characteristics.cost; }
    set cost(cost: ManaCost) { this.baseValues.cost = cost; this.changed(); }
    get variableManaSymbols() { return ManaUtility.countVariableSymbols(this.def.cost); }
    get xPaymentColour() {
        const { definition, wordReplacements } = this.characteristics;
        const colour = definition.xPaymentColour;
        return colour ? ManaColour[readWord(colour, WordKind.Colour, wordReplacements)] : ManaColour.Generic;
    }
    get colours() { return this.characteristics.colours; }
    set colours(value: ReadonlySet<CardColour>) {
        const colours = new Set(value);
        this.addObjectEffect([change(Layer.Colour, () => [colours] as const,
            (state, replacement) => { state.colours = replacement; })], true);
    }

    // 400.7a: A characteristic-changing resolution follows a permanent spell into play,
    // retaining its original timestamp. Other zone changes create a fresh rules object.
    carryResolutionEffectsTo(entering: Permanent) {
        gameEventManager.effects.layers.continuesFromSpell(entering, this);
        for (const effect of this.localEffects)
            if (effect.followsResolution) entering.addObjectEffect(effect.changes, false, effect.timestamp());
    }

    addObjectEffect(changes: readonly LayerChange[], followsResolution = false,
        timestamp = gameEventManager.effects.layers.nextTimestamp()) {
        const effect = { changes, select: () => [this], timestamp: () => timestamp, followsResolution };
        this.localEffects.add(effect);
        this.changed();
        return () => { if (this.localEffects.delete(effect)) this.changed(); };
    }

    protected changed() { if (this.zone) gameEventManager.effects.layers.changed(); }
    get types() { return this.characteristics.types; }
    set types(types: readonly CardType[]) { this.baseValues.types = [...types]; this.changed(); }
    hasType(type: CardType) { return this.types.includes(type); }
    get supertypes() { return this.characteristics.supertypes; }
    hasSupertype(type: CardSupertype) { return this.supertypes.includes(type); }
    get subtypes() { return this.characteristics.subtypes; }
    set subtypes(subtypes: readonly string[]) { this.baseValues.subtypes = [...subtypes]; this.changed(); }
    get baseSubtypes() { return this.baseValues.subtypes; }

    getPowerToughness({ power, toughness } = this.characteristics) { return { power, toughness }; }
    get power() { return this.characteristics.power; }
    set power(power: number) { this.baseValues.basePower = this.baseValues.power = power; this.changed(); }
    get toughness() { return this.characteristics.toughness; }
    set toughness(toughness: number) { this.baseValues.baseToughness = this.baseValues.toughness = toughness; this.changed(); }
    get abilities() { return this.characteristics.abilities; }
    set abilities(abilities: readonly Ability[]) {
        this.baseValues.abilities = abilities.filter(ability => !ability.grantedBy && this.basicLandAbilities.get(ability.def) !== ability);
        this.changed();
    }

    withLandAbilities(state: Characteristics) {
        const abilities = this.basicLandAbilities.size
            ? state.abilities.filter(ability => this.basicLandAbilities.get(ability.def) !== ability)
            : [...state.abilities];
        if (!state.types.includes(CardType.Land))
            return abilities.length === state.abilities.length ? state.abilities : abilities;
        for (const subtype of new Set(state.subtypes)) {
            const def = getBasicLandMana(subtype);
            if (!def) continue;
            if (!this.basicLandAbilities.has(def)) this.basicLandAbilities.set(def, this.createAbility(def));
            abilities.push(this.basicLandAbilities.get(def));
        }
        return abilities.length === state.abilities.length && abilities.every((ability, i) => ability === state.abilities[i])
            ? state.abilities : abilities;
    }

    reconcileCharacteristics(state: Characteristics, states: ReadonlyMap<CardObject, Characteristics>): (() => void) | void {
        for (const ability of this.activeAbilities) {
            if (!state.abilities.includes(ability)) {
                this.activeAbilities.delete(ability);
                ability.cleanup();
                // The source can lose this ability in layer 6 after its effect has already
                // begun. Reconcile any continuing grants against the same final snapshot.
                for (const part of ability.parts) part.reconcileLayers?.(states);
            }
        }
        for (const ability of state.abilities) {
            if (!this.activeAbilities.has(ability)) {
                this.activeAbilities.add(ability);
                ability.setup();
            }
            for (const part of ability.parts) part.reconcileLayers?.(states);
        }
    }

    protected stopAbilities() {
        for (const ability of this.activeAbilities) ability.cleanup();
        this.activeAbilities.clear();
    }

    grantAbility(def: AbilityDef, source: CardObject) {
        const timestamp = gameEventManager.effects.layers.nextTimestamp();
        const grant = abilityGrant(def, source, () => timestamp);
        const ability = grant.forObject(this);
        const revoke = grant.change.canStartOn(this) ? this.addObjectEffect([grant.change], false, timestamp) : () => {};
        return { ability, revoke };
    }

    enterZone(zone: Zone) {
        super.enterZone(zone);
        this.timestamp ||= gameEventManager.effects.layers.nextTimestamp();
        gameEventManager.effects.layers.track(this);
    }

    retire() {
        super.retire();
        this.endFaceDown();
        this.stopAbilities();
        gameEventManager.effects.layers.forget(this);
    }

    canPlayFrom(player: Player, instruction?: PlayInstruction) {
        return this.owner === player && (this.zone === player.hand
            || (!instruction && !!game.commander?.canCast(player, this)));
    }

    canPlay(instruction?: PlayInstruction) {
        if (!this.canPlayFrom(this.owner, instruction) || (instruction
            ? !instruction.source || instruction.card !== this || instruction.source !== game.stack.resolvingObject
            : game.priorityPlayer !== this.owner))
            return false;

        // 117.1a and 116.2a: Other spells and land plays use main-phase timing.
        if (!instruction && !this.hasType(CardType.Instant) && !game.canActAsSorcery(this.owner))
            return false;
        if (!gameEventManager.checkEvent(new GameEvent_CheckPlayCard(this)))
            return false;

        const proposed = this.proposedSpell(instruction);
        if (proposed.hasType(CardType.Land))
            return this.owner === game.currentTurnPlayer() && GameEvent_CheckLandPlayLimit.allows(this.owner);

        return proposed.abilities.every(ability => ability.parts.every(part => part.canCast?.() ?? true))
            && (proposed.def.spellModes
                ? proposed.def.spellModes.some((_, mode) => proposed.canChooseSpellMode(mode, instruction))
                : (proposed.spellTargeter?.hasLegalTargets(instruction) ?? true));
    }

    canChooseSpellMode(mode: number, instruction?: PlayInstruction): boolean {
        // 700.2a: A mode may be chosen only if its casting requirements can be met.
        return Number.isInteger(mode) && !!this.def.spellModes?.[mode]
            && this.getSpellModeAbilities(mode).every(ability => ability.parts.every(part => part.canCast?.() ?? true))
            && (this.getSpellTargeter(mode)?.hasLegalTargets(instruction) ?? true);
    }

    get spellTargeter(): AbilityPart_Target | undefined {
        return this.getSpellTargeter();
    }

    private castingAbilities(mode?: number) {
        return mode === undefined ? this.abilities : [...this.abilities, ...this.getSpellModeAbilities(mode)];
    }

    getCastingCost(mode?: number) {
        const costs = this.castingAbilities(mode).flatMap(ability => ability.castingCosts);
        if (costs.length > 1)
            throw new Error("Multiple additional casting costs are not supported");
        return costs[0];
    }

    getSpellTargeter(mode?: number): AbilityPart_Target | undefined {
        // 700.2c: Only the chosen mode contributes its targets.
        for (const ability of this.castingAbilities(mode)) {
            // 115.1c–d: Activated and triggered abilities choose their targets separately from the spell.
            if (ability.activatable || ability.triggered)
                continue;

            const targeter = ability.targeter;
            if (targeter)
                return targeter;
        }
    }

    getSpellModeAbilities(mode: number): readonly Ability[] {
        const modeDef = this.def.spellModes?.[mode];
        if (!modeDef)
            return [];

        const modes = this.spellModeAbilities ??= new Map();
        if (!modes.has(mode))
            modes.set(mode, modeDef.abilities.map(ability => makeAbility(ability, this)));
        return modes.get(mode);
    }

    canAttachTo(target: CardObject): boolean {
        // 701.3a: Check the attachment's own restrictions and effects on the intended recipient.
        const restrictions = this.abilities.flatMap(ability => ability.parts).filter(part => part.canAttachTo);
        return target !== this && (restrictions.length ? restrictions.every(part => part.canAttachTo(target))
            : target.zone instanceof Battlefield)
            && gameEventManager.checkEvent(new GameEvent_CheckAttachment(this, target));
    }

    checkState(actions: GameEvent[]) {
        for (const ability of this.abilities) {
            for (const part of ability.parts)
                part.checkState?.(actions);
        }
    }

    // Getters
    hasKeyword(keyword: Keyword) {
        return this.abilities.some(a => a.def.keyword === keyword);
    }
}

export interface PhasingGroup {
    readonly root: Permanent;
}

export class Permanent extends CardObject {
    private copiedFace?: Readonly<CardDef>;
    get printedFace() { return this.faceDown ? faceDownCreature : this.copiedFace ?? this.card.def; }
    get isCopy() { return this.copiedFace !== undefined; }

    applyCopiableEntryChanges(values: Partial<Pick<Characteristics, "power" | "toughness" | "subtypes" | "abilities">>) {
        // CR 208.2b, 707.2: Entry choices that set P/T are part of the permanent's copiable values.
        this.addObjectEffect([change(Layer.Copy, () => [values] as const,
            (state, characteristics) => { Object.assign(state, characteristics); })]);
    }

    private removeCopyEffect?: () => void;

    installCopy(face: Readonly<CardDef>, copy: Characteristics, timestamp: number) {
        this.copiedFace = face;
        this.copiedValues = copy;
        const previous = this.removeCopyEffect;
        this.removeCopyEffect = this.addObjectEffect([change(Layer.Copy, () => [copy] as const,
            (state, values) => { Object.assign(state, values); })], false, timestamp);
        previous?.();
    }

    private attachment?: CardObject;
    private observedAttachment?: CardObject;
    private baseController: Player;
    private currentController: Player;
    private readonly controlOrAttachmentListeners = new Set<() => void>();
    lastAttackedTurn?: number;
    private controlledSinceTurn: number;
    private isTapped = false;
    get tapped() { return this.isTapped; }
    set tapped(value: boolean) { this.isTapped = value; this.changed(); }
    damageTaken = 0;

    private phase?: { group: PhasingGroup; characteristics: Readonly<Characteristics> };
    get phasingGroup() { return this.phase?.group; }
    override get phasedOut() { return !!this.phase; }
    // CR 702.26b–d: Keep the battlefield object and hide it from ordinary zone queries.
    override get zone() { return this.phasedOut ? undefined : this.physicalZone; }
    override get characteristics() { return this.phase?.characteristics ?? super.characteristics; }

    phaseOut(group: PhasingGroup, characteristics: Readonly<Characteristics>) {
        const zone = this.zone;
        if (!(zone instanceof Battlefield)) return;
        this.phase = { group, characteristics };
        zone.setPhasedOut(this, true);
        CombatManager.removeFromCombat(this);
        gameEventManager.afterSimultaneousChanges(() => {
            if (this.phase?.group === group) this.stopAbilities();
        });
    }

    phaseIn(tapped: boolean) {
        const zone = this.physicalZone;
        if (!this.phase || !(zone instanceof Battlefield)) return;
        // CR 702.26i: A directly phased-out attachment keeps its host if the object is still in its zone.
        if (this.attachment && !this.attachment.physicalZone) this.attachment = undefined;
        // Oubliette sets the tapped status as part of phasing in.
        if (tapped) this.isTapped = true;
        this.phase = undefined;
        zone.setPhasedOut(this, false);
    }

    constructor(card: Card, controller: Player, attachedTo?: CardObject) {
        super(card);
        this.baseController = this.currentController = controller;
        this.controlledSinceTurn = game?.options ? game.turnNumber : -1;
        this.attachment = attachedTo;
    }

    protected override get initialController() { return this.retired ? this.currentController : this.baseController; }
    override get controller() { return super.controller; }
    override set controller(player: Player) {
        const previous = this.controller;
        if (this.zone instanceof Battlefield && previous !== player
            && !gameEventManager.checkEvent(new GameEvent_CheckControlChange(this, previous, player))) return;
        this.baseController = player;
        this.changed();
    }

    private worldSince?: number;
    get worldSinceSequence() { return this.worldSince; }

    override reconcileCharacteristics(state: Characteristics, states: ReadonlyMap<CardObject, Characteristics>) {
        super.reconcileCharacteristics(state, states);
        // CR 704.5k: Simultaneous changes share this sequence independently of layer timestamps.
        if (this.zone instanceof Battlefield) {
            if (state.supertypes.includes(CardSupertype.World))
                this.worldSince ??= gameEventManager.effects.layers.reconciliationSequence;
            else this.worldSince = undefined;
        }
        if (!state.types.includes(CardType.Creature))
            CombatManager.removeFromCombat(this);
        const controller = state.controller;
        const controlChanged = controller !== this.currentController;
        const attachmentChanged = this.observedAttachment !== this.attachment;
        this.observedAttachment = this.attachment;
        if (controlChanged) {
            this.currentController = controller;
            this.controlledSinceTurn = game?.options ? game.turnNumber : -1;
            CombatManager.removeFromCombat(this);
        }
        const zone = this.zone;
        if (zone instanceof Battlefield && zone !== controller.battlefield) {
            // 400.1: A control change moves the object between partitions of the same battlefield.
            removeItem(zone.objects, this);
            controller.battlefield.objects.push(this);
            this.currentZone = controller.battlefield;
        }
        if (controlChanged || attachmentChanged)
            return this.notifyControlOrAttachmentChanged;
    }

    private readonly notifyControlOrAttachmentChanged = () => {
        for (const update of this.controlOrAttachmentListeners) update();
    };

    onControlOrAttachmentChanged(update: () => void) {
        this.controlOrAttachmentListeners.add(update);
        return () => this.controlOrAttachmentListeners.delete(update);
    }

    get attackedThisTurn() {
        return this.lastAttackedTurn === game.turnNumber;
    }

    get controlledSinceTurnStart() {
        return this.controlledSinceTurn < this.controller.lastTurnStartedAt;
    }

    hasSummoningSickness(action: SummoningSicknessAction) {
        // CR 302.6: The control-duration restriction applies to attacks and tap costs.
        return this.hasType(CardType.Creature) && !this.controlledSinceTurnStart
            && gameEventManager.checkEvent(new GameEvent_CheckSummoningSickness(this, action));
    }

    get canPayTapCost() {
        return this.zone instanceof Battlefield && !this.tapped && !this.hasSummoningSickness(SummoningSicknessAction.PayTapCost);
    }

    get attachedTo() { return this.attachment; }

    set attachedTo(target: CardObject | undefined) { this.attachTo(target); }

    attachTo(target: CardObject | undefined, timestamp?: number) {
        if (this.attachment === target)
            return;

        this.attachment = target;
        if (this.zone instanceof Battlefield) {
            if (target) this.timestamp = timestamp ?? gameEventManager.effects.layers.nextTimestamp();
            this.changed();
        }
    }

    public getPotentialMana(actor: Player): Readonly<ManaAmount> {
        // TODO: Optimise with a canAddMana flag?
        let potentialMana: ManaAmount = [0, 0, 0, 0, 0, 0];

        if (this.zone === actor.battlefield && this.controller === actor) {
            for (const ability of this.abilities) {
                if (!ability.def.isManaAbility || !ability.isFreeTap || !ability.canActivate()) continue;
                for (const { mana } of GameEvent_CheckTappedMana.plans(this, ability)) {
                    // Each free tap is an alternative use of this permanent.
                    if (ManaUtility.asGeneric(mana) > ManaUtility.asGeneric(potentialMana))
                        potentialMana = mana;
                }
            }
        }

        return potentialMana;
    }

    canActivate(ability: Ability, actor: Player, allowManaWithoutPriority = false) {
        return this.zone instanceof Battlefield && this.abilities.includes(ability) && ability.canBeActivatedBy(actor)
            && (game.priorityPlayer === actor || (allowManaWithoutPriority && ability.def.isManaAbility))
            && ability.canActivate(undefined, actor);
    }

    hasLegalAttachment(): boolean {
        return !!this.attachedTo && this.canAttachTo(this.attachedTo);
    }

    checkState(actions: GameEvent[]) {
        super.checkState(actions);
        if (!(this.zone instanceof Battlefield))
            return;
        // CR 122.3 and 704.5q: Opposing +1/+1 and -1/-1 counters cancel on any permanent.
        const plus = CounterKind.PlusOnePlusOne;
        const minus = CounterKind.MinusOneMinusOne;
        const pairs = Math.min(this.counters.get(plus) ?? 0, this.counters.get(minus) ?? 0);
        if (pairs > 0) {
            actions.push(new GameEvent_ChangeCounters(this, plus, CounterOperation.Remove, pairs),
                new GameEvent_ChangeCounters(this, minus, CounterOperation.Remove, pairs));
        }
        const base = this.characteristics;
        if (!base.types.includes(CardType.Creature)) {
            // 506.4: Losing an animation effect also removes an attacker or blocker from combat.
            if (CombatManager.attackingCreatures.has(this) || CombatManager.blockingCreatures.has(this) || CombatManager.isBlocking(this)) {
                CombatManager.removeFromCombat(this);
                gameEventManager.effects.layers.invalidateSnapshots();
            }
            return;
        }

        // 704.5f–g: Zero toughness puts a creature into the graveyard. Lethal damage destroys it.
        const { toughness } = this.getPowerToughness(base);
        if (toughness <= 0)
            actions.push(new GameEvent_ChangeCardZone(this, this.owner.graveyard));
        else if (toughness > 0 && this.damageTaken >= toughness)
            actions.push(new GameEvent_DestroyPermanent(this));
    }

    destroy(): boolean {
        if (!(this.zone instanceof Battlefield)) {
            console.error(`${this.logName} was destroyed but was not on battlefield`);
            return false;
        }

        gameEventManager.addEvent(new GameEvent_DestroyPermanent(this));
        return true;
    }

}

export class Spell extends CardObject {
    private chosenTargets: readonly ActionTarget[];
    get targets() { return this.chosenTargets; }
    resolvedPermanent?: Permanent;
    override get resolvedDamageSource() { return this.resolvedPermanent; }

    constructor(card: Card, readonly caster: Player, targets: readonly ActionTarget[],
        chosenX = 0, readonly chosenMode?: number, readonly additionalCostCard?: CardObject, faceDown = false,
        readonly targetDivision?: readonly number[]) {
        super(card, chosenMode, chosenX);
        this.faceDown = faceDown;
        this.chosenTargets = [...targets];
        // 107.3a: X in the cost of a spell on the stack equals its announced value.
        if (this.variableManaSymbols)
            this.cost = ManaUtility.withX(this.cost, this.variableManaSymbols, chosenX);
    }

    chooseNewTargets(finish: () => void) {
        const targeter = this.spellTargeter;
        if (!targeter || !this.targets.length) {
            finish();
            return;
        }
        targeter.chooseTargets(this.controller, targets => {
            this.chosenTargets = [...targets];
            finish();
        }, { required: true, originalTargets: this.targets });
    }

    protected override get initialController() { return this.caster; }

    get isPermanent(): boolean {
        // 110.4b: Permanent spells enter the battlefield as part of resolution.
        return this.hasType(CardType.Artifact) || this.hasType(CardType.Creature) || this.hasType(CardType.Enchantment);
    }
}

export class StackAbility extends GameObject {
    private resolvingAbility: Ability;
    get ability() { return this.resolvingAbility; }
    private chosenTargets: readonly ActionTarget[];
    get targets() { return this.chosenTargets; }

    constructor(readonly controller: Player, readonly source: CardObject, ability: Ability,
        private readonly signal: string, inputs: Ability["slate"] = {}, targets: readonly ActionTarget[] = []) {
        super();
        this.chosenTargets = [...targets];
        this.resolvingAbility = copyAbilityForResolution(ability, controller, inputs);
    }

    chooseTriggerTargets(ready: () => void) {
        const definitions = this.ability.triggerModes;
        if (definitions) {
            // CR 603.3c: Choose a legal mode first, using the trigger's captured context for its targets.
            const modes = definitions.map(definition => copyAbilityForResolution(definition, this.controller, this.ability.slate));
            const legal = (index: number) => !!modes[index] && (modes[index].targeter?.hasLegalTargets() ?? true);
            const options = modes.map((mode, index) => ({ text: mode.getRulesText(), enabled: legal(index) }));
            if (options.some(option => option.enabled)) game.requestModeChoice({ player: this.controller,
                sourceName: this.source.name, required: true, options,
            }, index => {
                this.resolvingAbility = modes[index];
                this.chooseTriggerTargets(ready);
            }, legal);
            return;
        }
        const targeter = this.ability.targeter;
        if (!targeter) {
            ready();
            return;
        }
        targeter.chooseTargets(this.controller, targets => {
            this.chosenTargets = targets;
            ready();
        }, { required: true });
    }

    resolve() {
        if (!this.zone && !this.ability.def.isManaAbility)
            return;

        // 608.2b: Recheck targeting restrictions against the current game state.
        const targeter = this.ability.targeter;
        if (targeter && !targeter.applyLegalTargets(this.targets))
            return;

        gameEventManager.effects.resolveFrom(this.source, () => this.ability.fireSignal(this.signal));
    }
}

export class TriggeredStackAbility extends StackAbility {
    static create(controller: Player, ability: Ability, signal: string, inputs: Ability["slate"] = {}): TriggeredStackAbility | undefined {
        // 603.4: Evaluate the condition against this occurrence, including its event inputs.
        if (controller.lossReason !== undefined) return;
        const trigger = new TriggeredStackAbility(controller, ability.source, ability, signal, inputs);
        return trigger.ability.meetsConditions() ? trigger : undefined;
    }

    override resolve() {
        // 608.2a: Check the intervening condition again before any resolution instructions.
        if (this.ability.meetsConditions())
            super.resolve();
    }
}
