import type { AbilityPart } from "@engine/abilities/parts/AbilityPart";
import { type CardState,snapshotCardState } from "@engine/CardState";
import type { ActionTarget } from "@engine/actions";
import { CardKind } from "@engine/Card";
import { CombatManager } from "@engine/CombatManager";
import type { LayerChange } from "@engine/effects/Layers";
import { type CounterKind,CounterOperation } from "@engine/Counters";
import { GameEvent_ChangeCounters } from "./GameEvent_ChangeCounters";
import { GameEvent_EnterUntapped } from "./GameEvent_CardInteractionChecks";
import gameEventManager,{ GameEvent,GameEventType } from "@engine/events/GameEventManager";
import { CardObject,Permanent,Spell } from "@engine/GameObject";
import type Player from "@engine/Player";
import { Stack } from "@engine/Stack";
import { Battlefield,type Graveyard,ZoneKind,type Zone } from "@engine/Zone";
import { type AppendGameRecord,GameRecordType,type ZoneChanged } from "./GameRecord";
import { cardReveal } from "./GameEvent_RevealCard";

// CR 603.10a: Read the battlefield before any move, then confirm which moves actually occurred.
export function beforeZoneChange(prepare: (move: GameEvent_ChangeCardZone) => ((event: ZoneChanged) => void) | undefined) {
    return gameEventManager.records.beforeBatch(actions => {
        const callbacks = new Map<GameEvent_ChangeCardZone, (event: ZoneChanged) => void>();
        for (const action of actions) {
            if (action instanceof GameEvent_ChangeCardZone) {
                const callback = prepare(action);
                if (callback) callbacks.set(action, callback);
            }
        }
        if (!callbacks.size) return;
        return events => {
            for (const event of events) {
                if (event.type === GameRecordType.ZoneChanged)
                    callbacks.get(event.cause)?.(event);
            }
        };
    });
}

type ZoneChangeOptions = {
    bottomOfLibrary?: boolean;
    faceDown?: { readonly description: string };
    controller?: Player;
    putOntoBattlefieldBy?: Player;
    attachedTo?: CardObject;
    illegalAttachmentDestination?: Graveyard;
    targets?: readonly ActionTarget[];
    targetDivision?: readonly number[];
    chosenX?: number;
    chosenMode?: number;
    additionalCostCard?: CardObject;
    entersTapped?: boolean;
    entryCounters?: ReadonlyMap<CounterKind, number>;
    entryLayerChanges?: (permanent: Permanent) => readonly LayerChange[];
};

export class GameEvent_ChangeCardZone extends GameEvent {
    type = GameEventType.ChangeCardZone;
    readonly oldZone?: Zone;
    newObject?: CardObject;
    resolvesPermanentSpell = false;
    putsOnTopOfLibrary = false;

    constructor(readonly oldObject: CardObject, public newZone: Zone,
        private readonly options?: ZoneChangeOptions) {
        super();
        this.oldZone = oldObject.zone;
        this.label = `Card ${oldObject.logName} changed zones from ${this.oldZone?.name} to ${newZone.name}`;
    }

    private beforeMove?: CardState;

    captureBeforeBatch() {
        this.beforeMove = this.canMove ? snapshotCardState(this.oldObject) : undefined;
    }

    private entering?: Permanent;
    private readonly entryInstructions: (() => void)[] = [];
    private timestamp?: number;

    override get timestampAssignment() {
        if (!this.canMove) return undefined;
        const card = this.oldObject;
        const player = this.entering?.controller ?? (this.newZone instanceof Stack ? this.options?.controller : undefined) ?? card.owner;
        return { card, player, destination: this.newZone.kind, assign: (timestamp: number) => { this.timestamp = timestamp; } };
    }

    protected get canMove() {
        // 400.1: Both players' battlefield lists represent the same zone.
        const origin = this.oldObject.zone;
        if (this.oldObject.phasedOut || this.oldObject.owner.lossReason !== undefined) return false;
        if ((this.newZone instanceof Battlefield || this.newZone instanceof Stack)
            && (this.options?.controller ?? this.oldObject.controller ?? this.oldObject.owner).lossReason !== undefined)
            return false;
        const fromBattlefield = origin instanceof Battlefield;
        // CR 111.8: A departed token remains in its destination until state-based actions remove it.
        if (this.oldObject.card.kind === CardKind.Token && origin && !fromBattlefield)
            return false;
        const stillInOrigin = origin === this.oldZone || (fromBattlefield && this.oldZone instanceof Battlefield);
        return !this.oldObject.retired && stillInOrigin && origin !== this.newZone
            && (!(this.newZone instanceof Stack) || !!this.options?.targets)
            && !(fromBattlefield && this.newZone instanceof Battlefield);
    }

    get departingPermanent() {
        return this.oldObject instanceof Permanent && this.oldZone instanceof Battlefield && this.canMove
            ? this.oldObject : undefined;
    }

    get incomingController() {
        // 110.2b: A resolving permanent spell uses the same controller as its entry preview.
        return this.resolvesPermanentSpell && this.oldObject instanceof Spell ? this.oldObject.caster
            : this.options?.controller ?? this.oldObject.controller ?? this.oldObject.owner;
    }

    get putOntoBattlefieldBy() {
        // CR 110.2a: The player putting a permanent onto the battlefield and its controller may differ.
        return this.options?.putOntoBattlefieldBy ?? this.effect?.ability.controller ?? this.incomingController;
    }

    override get preparation() {
        const { newZone } = this;
        if (!(newZone instanceof Battlefield) || !this.canMove)
            return undefined;
        const player = this.incomingController;
        return { player, prepare: (resume: (events: GameEvent[], before?: GameEvent[]) => void) => this.prepareEntry(player, resume) };
    }

    private prepareEntry(controller: Player, resume: (events: GameEvent[], before?: GameEvent[]) => void) {
        const { oldObject } = this;
        const spell = this.resolvesPermanentSpell && oldObject instanceof Spell ? oldObject : undefined;
        // 110.2b: A spell's caster remains the default controller if control of the spell changed.
        const entering = new Permanent(oldObject.card, spell?.caster ?? controller);
        entering.faceDown = spell?.faceDown ?? false;
        entering.faceDownInfo = spell?.faceDownInfo;
        spell?.carryResolutionEffectsTo(entering);
        if (this.options?.entryLayerChanges)
            entering.addObjectEffect(this.options.entryLayerChanges(entering));
        if (this.options?.entersTapped) entering.tapped = true;
        const entryEvents: GameEvent[] = Array.from(this.options?.entryCounters ?? [], ([kind, count]) =>
            new GameEvent_ChangeCounters(entering, kind, CounterOperation.Put, count));
        const priorEvents: GameEvent[] = [];

        // 614.5, 616.1c,f: Each replacement gets one opportunity. Copying can supply new ones.
        const applied = new Set<AbilityPart>();
        const next = () => {
            const [part] = entering.abilities.flatMap(ability => ability.parts)
                .filter(part => part.replaceEntry && !applied.has(part))
                .sort((a, b) => a.entryReplacementOrder - b.entryReplacementOrder);
            if (!part) {
                // CR 614.12: Check battlefield entry restrictions using the permanent as it would enter.
                if (!entering.tapped && !gameEventManager.checkEvent(new GameEvent_EnterUntapped(entering)))
                    entering.tapped = true;
                this.entering = entering;
                resume(entryEvents, priorEvents);
                return;
            }
            applied.add(part);
            part.replaceEntry(entering, instruction => {
                if (typeof instruction === "function") this.entryInstructions.push(instruction);
                else if (instruction instanceof GameEvent) entryEvents.push(instruction);
                else if (instruction) {
                    // CR 614.1c: An as-enters payment happens before the permanent reaches the battlefield.
                    priorEvents.push(...instruction.beforeEntry);
                    this.entryInstructions.push(instruction.apply);
                }
                next();
            }, spell);
        };
        next();
    }

    perform(record: AppendGameRecord): boolean {
        const { oldObject, oldZone, newZone, options } = this;
        const origin = oldObject.zone;
        if (!this.canMove)
            return false;

        // 400.7: Each zone change creates a new rules object for the same physical card.
        const controller = options?.controller ?? oldObject.controller ?? oldObject.owner;
        if (newZone instanceof Stack) {
            this.newObject = new Spell(oldObject.card, controller, options.targets, options.chosenX, options.chosenMode,
                options.additionalCostCard, !!options.faceDown, options.targetDivision && [...options.targetDivision]);
            if (options.faceDown) this.newObject.faceDownInfo = { id: this.newObject.id, description: options.faceDown.description };
        } else if (newZone instanceof Battlefield) {
            const permanent = this.entering;
            if (!permanent)
                return gameEventManager.performImmediate(this);
            const attachment = options?.attachedTo;
            if (attachment && !permanent.canAttachTo(attachment)) {
                const destination = options.illegalAttachmentDestination;
                if (!destination || destination === oldZone)
                    return false;

                this.newZone = destination;
                this.newObject = new CardObject(oldObject.card);
            } else {
                for (const apply of this.entryInstructions) apply();
                permanent.attachedTo = attachment;
                this.newObject = permanent;
            }
        } else {
            this.newObject = new CardObject(oldObject.card);
            if (newZone.kind === ZoneKind.Exile && options?.faceDown) {
                this.newObject.faceDown = true;
                this.newObject.faceDownInfo = { id: this.newObject.id, description: options.faceDown.description };
            }
        }

        const before = this.beforeMove ?? snapshotCardState(oldObject);
        if (oldObject instanceof Permanent)
            CombatManager.removeFromCombat(oldObject);
        if (origin)
            origin.onLeave(oldObject);
        else
            oldObject.retire();

        // 609.7a: Damage-source effects can follow a spell into the permanent it resolves as.
        if (this.resolvesPermanentSpell && oldObject instanceof Spell && this.newObject instanceof Permanent)
            oldObject.resolvedPermanent = this.newObject;

        if (this.timestamp !== undefined) this.newObject.timestamp = this.timestamp;
        const bottom = options?.bottomOfLibrary && this.newZone.kind === ZoneKind.Library;
        this.newZone.onEnter(this.newObject, bottom ? 0 : undefined);
        const newObject = this.newObject;
        const destination = this.newZone;
        // CR 708.9: Reveal the old face when it moves off the battlefield or stack.
        const revealed = oldObject.faceDown && !newObject.faceDown
            && (origin?.kind !== ZoneKind.Exile || destination.kind !== ZoneKind.Hand && destination.kind !== ZoneKind.Library);
        if (revealed) record(cardReveal(oldObject));
        record(() => ({ type: GameRecordType.ZoneChanged, oldObject, oldZone: origin, before,
            newObject, newZone: destination, after: snapshotCardState(newObject), cause: this }));
        const identity = options?.faceDown ? newObject.logName : oldObject.logName;
        const reveal = revealed ? ` (revealed: ${oldObject.card.def.name})` : "";
        this.label = `Card ${identity} changed zones from ${oldZone?.name} to ${destination.name}${reveal}`;
        return true;
    }
}

export class GameEvent_DestroyPermanent extends GameEvent_ChangeCardZone {
    type = GameEventType.DestroyPermanent;

    constructor(readonly permanent: Permanent, readonly destructionOptions?: { readonly canRegenerate?: boolean }) {
        super(permanent, permanent.owner.graveyard);
        this.label = `Permanent ${permanent.logName} destroyed`;
    }

    perform(record: AppendGameRecord): boolean {
        if (!(this.permanent.zone instanceof Battlefield) || !super.perform(record))
            return false;
        this.label = `Permanent ${this.permanent.logName} destroyed`;
        return true;
    }
}

export class GameEvent_SacrificePermanent extends GameEvent_ChangeCardZone {
    type = GameEventType.SacrificePermanent;

    constructor(readonly player: Player, readonly permanent: Permanent) {
        super(permanent, permanent.owner.graveyard);
    }

    protected override get canMove() {
        // 701.21a: Only a permanent's controller can sacrifice it.
        return this.permanent.controller === this.player && this.permanent.zone instanceof Battlefield && super.canMove;
    }

    perform(record: AppendGameRecord): boolean {
        if (!super.perform(record))
            return false;

        this.label = `Player ${this.player.id} sacrificed ${this.permanent.logName}`;
        return true;
    }
}

export enum DiscardCause {
    Effect,
    Cost,
    TurnBasedAction,
}

export class GameEvent_DiscardCard extends GameEvent_ChangeCardZone {
    type = GameEventType.DiscardCard;

    chooseDestination?: (finish: (destination: Zone) => void) => void;

    constructor(readonly player: Player, readonly cardObject: CardObject, readonly cause: DiscardCause) {
        super(cardObject, player.graveyard);
    }

    override get preparation() {
        if (!this.chooseDestination || !this.canMove) return super.preparation;
        return { player: this.player, prepare: (resume: (events: GameEvent[]) => void) => this.chooseDestination(destination => {
            this.newZone = destination;
            this.putsOnTopOfLibrary = destination === this.player.library;
            resume([]);
        }) };
    }

    protected override get canMove() {
        // 701.9a: Discard from the owner's hand.
        return this.cardObject.owner === this.player && this.cardObject.zone === this.player.hand && super.canMove;
    }

    perform(record: AppendGameRecord): boolean {
        if (!super.perform(record))
            return false;

        const hidden = this.newZone === this.player.library;
        const ability = this.effect?.ability;
        record({ type: GameRecordType.CardDiscarded, player: this.player, cause: this.cause,
            card: hidden ? undefined : this.cardObject, effectController: ability?.controller ?? ability?.source.controller });
        this.label = hidden ? `Player ${this.player.id} discarded a card to the top of their library`
            : `Player ${this.player.id} discarded ${this.cardObject.logName}`;
        return true;
    }
}
