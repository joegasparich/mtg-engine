import Card from "@engine/Card";
import { CounterKind,setCounterCount } from "@engine/Counters";
import { CardObject,Permanent,Spell,StackAbility } from "@engine/GameObject";
import { DecisionKind,type DecisionAnswer,type PlayerDecision } from "@engine/PlayerDecision";
import Player,{ type AutoPassMode } from "@engine/Player";
import { SubjectKind } from "@engine/PlayerObservation";
import { Stack } from "@engine/Stack";
import { StepIndex } from "@engine/Step";
import { CommandZone,Exile,ZoneKind,type Zone } from "@engine/Zone";
import { type ActionTarget,type Targeter } from "@engine/actions";
import { GameEvent_DealDamage } from "@engine/events/GameEvent_DealDamage";
import { GameEvent_Log,GameEventType,type GameEvent } from "@engine/events/GameEventManager";
import { GameEvent_StepEnd } from "@engine/events/GameEvent_Step";
import { GameEvent_StartTargeting } from "@engine/events/GameEvent_StartTargeting";
import { GameEvent_StackAbilityChanged } from "@engine/events/GameEvent_StackAbilityChanged";
import { GameEvent_RequestResolutionChoice,GameEvent_SubmitResolutionChoice,ResolutionChoiceKind,
    type CardResolutionChoice,type ResolutionChoice } from "@engine/events/GameEvent_ResolutionChoice";
import { GameRecordStream,GameRecordType,type GameRecord } from "@engine/events/GameRecord";
import type { BoardCombat,BoardEvents,BoardGame,BoardSource } from "@ui/boardSource";
import type UIRoot from "@ui/UIRoot";
import { cardData } from "~/index";
import { projectCard,projectStackAbility,type CardProjection,type VisibleCard } from "./boardProjection";
import { CommandKind,type GameSnapshot } from "./protocol";
import type { SendCommand } from "./setupView";
import type { BoardCue,BoardCueBatch } from "./boardCues";
import type { ThrowInput } from "./throw";

type Listener = (event: GameEvent) => void;

class RemoteEvents implements BoardEvents {
    revision = 0;
    readonly records = new GameRecordStream();
    readonly #listeners = new Map<GameEventType, Set<Listener>>();

    onPerformed(type: GameEventType, listener: Listener) {
        if (!this.#listeners.has(type)) this.#listeners.set(type, new Set());
        this.#listeners.get(type).add(listener);
    }

    offPerformed(type: GameEventType, listener: Listener) { this.#listeners.get(type)?.delete(listener); }

    onGamePerformed<T extends GameEvent>(type: GameEventType, listener: (event: T) => void) {
        const receive = (event: GameEvent) => listener(event as T);
        this.onPerformed(type, receive);
        return () => this.offPerformed(type, receive);
    }

    emit(event: GameEvent | GameEventType) {
        const value = typeof event === "number" ? new GameEvent_Log(event, "") : event;
        for (const listener of this.#listeners.get(value.type) ?? []) listener(value);
        if (value.type !== GameEventType.All)
            for (const listener of this.#listeners.get(GameEventType.All) ?? []) listener(value);
    }
}

type Placement = { projection: CardProjection; zone: Zone; data?: VisibleCard };
type Target = { kind: SubjectKind; id: number };

export class RemoteBoardSource implements BoardSource, BoardGame {
    readonly game = this;
    readonly events = new RemoteEvents();
    readonly players: Player[];
    readonly stack = new Stack();
    readonly exile = new Exile();
    readonly options: BoardGame["options"] = { allowAutoSkip: true };
    readonly commander?: BoardGame["commander"];
    readonly infiniteMana = false;
    dealingOpeningHands = false;
    pendingTargeter: Targeter | undefined;
    pendingCombatDamageChoice: BoardGame["pendingCombatDamageChoice"];
    #resolution?: ResolutionChoice;
    #decision?: PlayerDecision;
    #frame: GameSnapshot;
    #send: SendCommand;
    #submitting?: number;
    #connected = true;
    #lastCue?: number;

    readonly #cards = new Map<number, CardProjection>();
    readonly #stackAbilities = new Map<number, StackAbility>();
    #placed = new Map<number, Placement>();
    #resolve?: Spell | StackAbility;
    #nextHidden = 0;
    readonly #hiddenHands = new Map<number, CardProjection[]>();
    readonly #labels = new Map<number, ReadonlyMap<Permanent, string>>();
    readonly #attacks = new Map<Permanent, Player>();
    readonly #blocks = new Map<Permanent, Set<Permanent>>();
    #bands: ReadonlySet<Permanent>[] = [];

    constructor(frame: GameSnapshot, send: SendCommand) {
        this.#frame = frame;
        this.#send = send;
        this.players = frame.view.players.map(({ id, name }) => new Player(id, [], name));
        if (frame.view.commandZone) {
            const commanders = new Map(this.players.flatMap(player => {
                const name = frame.view.players[player.id].commander?.name;
                return name ? [[player, new Card(cardData.find(def => def.name === name), player)] as const] : [];
            }));
            this.commander = {
                zone: new CommandZone(), commanderFor: player => commanders.get(player),
                tax: card => card ? this.#frame.view.players[card.owner.id].commander?.tax ?? 0 : 0,
                damageTo: player => [...this.#frame.view.players[player.id].commanderDamageTaken ?? []],
            };
        }
        Object.defineProperty(this.stack, "resolvingObject", { get: () => this.#resolve });
    }

    get combat(): BoardCombat {
        return {
            attackingCreatures: this.#attacks, blockingCreatures: this.#blocks,
            declaredAnyAttackers: this.#frame.view.declaredAttackers,
            attackingBands: this.#bands, labels: this.#labels.values(),
            declarationLimit: () => this.#frame.view.declarationLimit ?? Infinity,
            blockRelationships: () => this.#blockRelationships(),
            onLabelsChanged: () => () => false,
        };
    }

    *#blockRelationships(): Generator<[Permanent, Permanent]> {
        for (const { blocker, attacker } of this.#frame.view.blocks) {
            const from = this.#permanent(blocker), to = this.#permanent(attacker);
            if (from && to) yield [from, to];
        }
    }

    get turnNumber() { return this.#frame.view.turn; }
    get roundNumber() { return this.#frame.roundNumber; }
    get currentStepIndex() { return this.#frame.view.step; }
    get isOver() { return this.#frame.view.isOver; }
    get winner() { return this.players[this.#frame.view.winner]; }
    get remainingPlayers() { return this.players.filter(player => player.lossReason === undefined); }
    get decisionPlayer() { return this.players[this.#frame.view.chooser] ?? null; }
    get declarationPlayer() { return this.players[this.#frame.view.declarationPlayer] ?? null; }
    get priorityPlayer() { return this.players[this.#frame.view.priorityPlayer] ?? null; }
    get hasPendingPlayerInput() { return !!this.#decision && this.#decision.kind !== DecisionKind.Actions; }
    activePlayer() { return this.declarationPlayer ?? this.priorityPlayer; }
    currentTurnPlayer() { return this.players[this.#frame.view.turnPlayer]; }
    viewer() { return this.players[this.#frame.view.viewer] ?? null; }

    hasDecisionFor(player: Player | null) { return !!this.currentDecision(player) && this.#connected; }

    currentDecision(viewer: Player | number = this.viewer()): PlayerDecision | null {
        return (typeof viewer === "number" ? viewer : viewer?.id) === this.#decision?.chooser && this.#decision
            ? this.#decision : null;
    }

    canSubmitDecision(viewer: Player | number, id: number, answer: unknown): boolean {
        const decision = this.currentDecision(viewer);
        if (!decision || decision.id !== id || !this.#connected) return false;
        if (answer === null) return "cancellable" in decision && decision.cancellable;
        const indices = (length: number) => Array.isArray(answer)
            && answer.every(index => Number.isSafeInteger(index) && index >= 0 && index < length);
        const amounts = (length: number, total: number) => Array.isArray(answer) && answer.length === length
            && answer.every(amount => Number.isSafeInteger(amount) && amount >= 0)
            && answer.reduce((sum, n) => sum + n, 0) === total;
        // Presentation checks guide the controls. The server validates every command against its live decision.
        switch (decision.kind) {
            case DecisionKind.Actions:
                return Number.isInteger(answer) && !!decision.options[answer as number]
                    || !!answer && typeof answer === "object" && ("bands" in answer || "combat" in answer);
            case DecisionKind.Options: return Number.isInteger(answer) && typeof decision.options[answer as number] === "string";
            case DecisionKind.Targets: return indices(decision.options.length) && (answer as number[]).length === decision.count;
            case DecisionKind.Cards: return indices(decision.options.length) && (answer as number[]).length >= decision.min
                && (answer as number[]).length <= decision.max;
            case DecisionKind.Number: return typeof answer === "number" && Number.isSafeInteger(answer)
                && answer >= decision.min && answer <= decision.max;
            case DecisionKind.CombatDamage: return amounts(decision.recipients.length, decision.total);
            case DecisionKind.DamageAllocation: return amounts(decision.hits.length, decision.total)
                && (answer as number[]).every((amount, index) => amount <= decision.hits[index].max);
            case DecisionKind.ManaSpend: return amounts(6, decision.total);
        }
    }

    submitDecision(viewer: Player | number, id: number, answer: unknown) {
        if (this.#submitting === id || !this.canSubmitDecision(viewer, id, answer)) return false;
        this.#submitting = id;
        void this.#send({ kind: CommandKind.Decide, context: this.#frame.context, id, answer: answer as DecisionAnswer })
            .then(accepted => { if (!accepted && this.#submitting === id) this.#submitting = undefined; });
        return true;
    }

    async submitThrow(aim: ThrowInput) {
        const id = this.#decision?.id;
        if (!this.#frame.throwBoard || id === undefined || this.#submitting === id || !this.#connected) return false;
        this.#submitting = id;
        const accepted = await this.#send({ kind: CommandKind.Throw, context: this.#frame.context, id, aim });
        if (!accepted && this.#submitting === id) this.#submitting = undefined;
        return accepted;
    }

    priorityMode(mode: AutoPassMode) {
        return this.#send({ kind: CommandKind.Priority, context: this.#frame.context, mode });
    }

    get throwLayout() { return this.#frame.throwBoard; }

    setConnected(connected: boolean) {
        if (this.#connected === connected) return;
        this.#connected = connected;
        if (!connected) this.#submitting = undefined;
        this.events.revision++;
        this.events.emit(GameEventType.PriorityChanged);
    }

    canSee(card: CardObject, zone?: ZoneKind) {
        if (zone !== ZoneKind.Hand && zone !== ZoneKind.Library) return card.id >= 0;
        return this.#placed.get(card.id)?.data !== undefined;
    }

    canInspect(card: CardObject) { return !!this.#placed.get(card.id)?.data?.inspectedName; }
    revealed(card: CardObject) { return this.#placed.get(card.id)?.zone.kind === ZoneKind.Library; }
    paymentSources(card: CardObject) { return this.#frame.paymentSources?.[card.id] ?? []; }

    #permanent(id: number) {
        const object = this.#cards.get(id)?.object;
        return object instanceof Permanent ? object : undefined;
    }

    #target(target?: Target) {
        if (!target) return;
        return target.kind === SubjectKind.Player ? this.players[target.id]
            : this.#cards.get(target.id)?.object ?? this.#stackAbilities.get(target.id);
    }

    #card(card: VisibleCard, zone?: Zone) {
        let projection = this.#cards.get(card.id);
        if (projection) projection.update(card, zone);
        else {
            projection = projectCard(card.id, this.players[card.owner], zone, card);
            this.#cards.set(card.id, projection);
        }
        return projection;
    }

    #newHidden(owner: Player, zone?: Zone) { return projectCard(--this.#nextHidden, owner, zone); }

    #zone(owner: Player, kind?: ZoneKind) {
        if (kind === ZoneKind.Stack) return this.stack;
        if (kind === ZoneKind.Command) return this.commander?.zone;
        if (kind === ZoneKind.Exile) return this.exile;
        return owner?.zones.find(zone => zone.kind === kind);
    }

    #renderCards(frame: GameSnapshot) {
        const positions = new Map<number, Placement>();
        function zoneCards(zone: Zone<CardObject>, cards: CardObject[]) {
            zone.objects.splice(0, zone.objects.length, ...cards);
        }
        const place = (zone: Zone, data: VisibleCard) => {
            const projection = this.#card(data, zone);
            positions.set(data.id, { projection, zone, data });
            return projection.object;
        };
        for (const row of frame.view.players) {
            const player = this.players[row.id];
            player.life = row.life;
            player.lossReason = row.lossReason;
            player.manaPool = [...row.manaPool];
            for (const kind of new Set([...player.counters.keys(), ...Object.keys(row.counters) as CounterKind[]]))
                setCounterCount(player, kind, row.counters[kind] ?? 0);
            zoneCards(player.battlefield, row.battlefield.map(card => place(player.battlefield, card) as Permanent));
            zoneCards(player.graveyard, row.graveyard.map(card => place(player.graveyard, card)));
            const hand = row.hand?.map(card => place(player.hand, card)) ?? [];
            const hidden = this.#hiddenHands.get(row.id) ?? [];
            this.#hiddenHands.set(row.id, hidden);
            const count = row.handSize - hand.length;
            while (hidden.length < count) hidden.push(this.#newHidden(player, player.hand));
            for (const projection of hidden.slice(0, count)) {
                positions.set(projection.object.id, { projection, zone: player.hand });
                hand.push(projection.object);
            }
            zoneCards(player.hand, hand);
            player.library.objects.length = 0;
            player.library.objects.length = row.librarySize;
            if (row.libraryTop) player.library.objects[row.librarySize - 1] = place(player.library, row.libraryTop);
        }
        zoneCards(this.exile, frame.view.exile.map(card => place(this.exile, card)));
        if (this.commander) zoneCards(this.commander.zone, frame.view.commandZone.map(card => place(this.commander.zone, card)));
        const { stack, resolving } = frame.view;
        const stackEntries = [...stack, ...resolving && !stack.some(entry => entry.id === resolving.id) ? [resolving] : []];
        for (const entry of stackEntries)
            if (!("source" in entry)) place(this.stack, entry);
        for (const [id, { projection, data }] of positions) {
            const object = projection.object;
            if (!data) continue;
            const controller = this.players[data.controller];
            Reflect.set(object, "controller", controller);
            if (object instanceof Permanent) Reflect.set(object, "attachedTo", this.#cards.get(data.attachedTo)?.object);
            if (id < 0) throw new Error("Visible card has an invalid ID");
        }
        const stackEntry = (entry: GameSnapshot["view"]["stack"][number]) => {
            if (!("source" in entry)) return positions.get(entry.id).projection.object as Spell;
            let ability = this.#stackAbilities.get(entry.id);
            if (!ability) {
                const source = this.#cards.get(entry.source)?.object
                    ?? (entry.sourceCard ? this.#card(entry.sourceCard).object
                        : projectCard(entry.source, this.players[entry.controller], undefined, undefined, entry.name).object);
                ability = projectStackAbility(entry.id, this.players[entry.controller], source, entry.rules, this.stack);
                this.#stackAbilities.set(entry.id, ability);
            }
            return ability;
        };
        const objects = stackEntries.map(stackEntry);
        // Connect targets after all stack objects exist, including when joining mid-resolution.
        stackEntries.forEach((entry, index) => Reflect.set(objects[index], "targets",
            (entry.targets ?? []).map(target => this.#target(target)).filter(Boolean)));
        this.stack.objects.splice(0, this.stack.objects.length, ...objects.slice(0, stack.length));
        this.#resolve = resolving && objects.find(object => object.id === resolving.id);
        return positions;
    }

    #displayPositions(root: UIRoot, previous: Map<number, Placement>, current: Map<number, Placement>, starting: boolean,
        moves: ReadonlyMap<number, number>) {
        const visibleZone = (zone: Zone) => zone.kind === ZoneKind.Hand || zone.kind === ZoneKind.Battlefield || zone.kind === ZoneKind.Stack;
        const departed = new Map([...previous].filter(([id]) => !current.has(id)));
        for (const [id, entry] of current) {
            if (!visibleZone(entry.zone)) continue;
            const before = previous.get(id);
            const object = entry.projection.object;
            if (before) {
                if (before.zone !== entry.zone) root.syncProjectedCard(object);
                else if (before.data?.attachedTo !== entry.data?.attachedTo) root.syncProjectedCard(object);
                continue;
            }
            const publicDeparture = moves.get(id);
            const moved = departed.has(publicDeparture) ? [publicDeparture, departed.get(publicDeparture)] as const
                : [...departed].find(([, other]) => other.projection.object.owner === object.owner
                && other.projection.key && other.projection.key === entry.projection.key)
                ?? (entry.zone === this.stack || entry.zone.kind === ZoneKind.Battlefield
                    ? [...departed].find(([, other]) => other.projection.object.owner === object.owner
                        && !other.data && other.zone.kind === ZoneKind.Hand) : undefined);
            if (moved) departed.delete(moved[0]);
            const origin = moved?.[1];
            const old = origin?.projection.object ?? this.#newHidden(object.owner, object.owner.library).object;
            const move = root.zoneAnimation({ oldObject: old, oldZone: origin?.zone ?? object.owner.library,
                newObject: object, newZone: entry.zone });
            if (starting && entry.zone.kind === ZoneKind.Hand) root.animations.enqueueOpeningDraw(object.owner.id, move);
            else root.animations.enqueue(move);
        }
        for (const { projection, zone } of departed.values()) {
            if (!visibleZone(zone)) continue;
            const object = projection.object;
            const destination = [...current.values()].find(entry => entry.projection.object.owner === object.owner
                && projection.key && projection.key === entry.projection.key && !previous.has(entry.projection.object.id));
            if (destination && !visibleZone(destination.zone)) {
                root.animations.enqueue(root.zoneAnimation({ oldObject: object, oldZone: zone,
                    newObject: destination.projection.object, newZone: destination.zone }));
            } else {
                this.events.records.publish([{ type: GameRecordType.ObjectLeftGame, object, zone, wasPhasedOut: object.phasedOut }], []);
            }
        }
    }

    #syncCombat(frame: GameSnapshot) {
        this.#attacks.clear();
        for (const { attacker, defender } of frame.view.attackers) {
            const permanent = this.#permanent(attacker);
            if (permanent) this.#attacks.set(permanent, this.players[defender]);
        }
        this.#blocks.clear();
        for (const { blocker, attacker } of frame.view.blockAssignments ?? frame.view.blocks) {
            const from = this.#permanent(blocker), to = this.#permanent(attacker);
            if (!from || !to) continue;
            if (!this.#blocks.has(from)) this.#blocks.set(from, new Set());
            this.#blocks.get(from).add(to);
        }
        this.#bands = frame.view.bands.map(band => new Set(band.map(id => this.#permanent(id)).filter(Boolean)));
        this.#labels.set(0, new Map(frame.view.combatLabels.flatMap(({ id, label }) => {
            const card = this.#permanent(id);
            return card ? [[card, label] as const] : [];
        })));
    }

    #targetRequest(decision: Extract<PlayerDecision, { kind: DecisionKind.Targets }>): Targeter | undefined {
        const player = this.players[decision.player];
        const source = this.#cards.get(decision.source)?.object
            ?? (this.#frame.targetingSource ? this.#card(this.#frame.targetingSource).object : undefined);
        if (!source) return;
        const candidates: ActionTarget[] = decision.options.map(option => this.#target(option)
            ?? projectCard(option.id, player, undefined, undefined, option.label).object);
        const originalTargets = decision.originalTargets?.map(index => candidates[index]);
        return { source, player, effect: decision.effect, targetType: decision.targetType,
            zone: decision.zone, count: decision.count, required: decision.required, originalTargets,
            candidates: () => candidates.filter(Boolean), canSelectTarget: target => candidates.includes(target),
            validateTargets: targets => targets.length === decision.count && targets.every(target => candidates.includes(target)),
            onTargeted: targets => { this.submitDecision(decision.chooser, decision.id, targets.map(target => candidates.indexOf(target))); },
            onCancelled: decision.cancellable ? () => { this.submitDecision(decision.chooser, decision.id, null); } : undefined,
        };
    }

    #cardChoice(decision: Extract<PlayerDecision, { kind: DecisionKind.Cards }>): CardResolutionChoice {
        const options = decision.options.map(entry => {
            const owner = this.players[entry.owner];
            const zone = this.#zone(owner, entry.zone);
            return entry.card ? this.#cards.get(entry.card.id)?.object ?? this.#card(entry.card, zone).object
                : this.#newHidden(owner, zone).object;
        });
        return { kind: ResolutionChoiceKind.Card, player: this.players[decision.player],
            sourceName: decision.sourceName, prompt: decision.prompt, options, count: decision.max, minCount: decision.min,
            presentation: decision.presentation, lookAtOptions: decision.lookAtOptions,
            source: this.#cards.get(decision.source)?.object,
            visibility: decision.visibility,
            earlierChoices: decision.earlierChoices?.map(row => ({ player: this.players[row.player],
                cards: row.cards.map(id => this.#cards.get(id)?.object).filter(Boolean), label: row.label })),
            canChoose: cards => this.canSubmitDecision(decision.chooser, decision.id, cards.map(card => options.indexOf(card))),
            submit: (_, cards) => { this.submitDecision(decision.chooser, decision.id, cards.map(card => options.indexOf(card))); },
        } as CardResolutionChoice;
    }

    #syncDecision(root: UIRoot, decision: PlayerDecision) {
        if (decision?.id === this.#decision?.id) return;
        const old = this.#decision;
        this.#decision = decision;
        this.#submitting = undefined;
        if (this.pendingTargeter) root.closeBoardTargeting();
        this.pendingTargeter = undefined;
        if (this.#resolution) this.events.emit(new GameEvent_SubmitResolutionChoice(this.#resolution, this.players[old.chooser], () => false));
        this.#resolution = undefined;
        if (this.pendingCombatDamageChoice) this.events.emit(GameEventType.SubmitCombatDamageChoice);
        this.pendingCombatDamageChoice = undefined;
        if (!decision) return;
        if (decision.kind === DecisionKind.Targets) {
            this.pendingTargeter = this.#targetRequest(decision);
            if (this.pendingTargeter) this.events.emit(new GameEvent_StartTargeting(this.pendingTargeter));
        } else if (decision.kind === DecisionKind.CombatDamage) {
            const source = this.#permanent(decision.source);
            this.pendingCombatDamageChoice = {
                player: this.players[decision.chooser], source, total: decision.total, reassign: decision.reassign,
                recipients: decision.recipients.map(recipient => this.#target(recipient) as Permanent | Player),
                canAssign: amounts => this.canSubmitDecision(decision.chooser, decision.id, amounts),
                submit: (_, amounts) => { this.submitDecision(decision.chooser, decision.id, amounts); },
            };
            this.events.emit(GameEventType.RequestCombatDamageChoice);
        } else if ("choiceKind" in decision) {
            this.#resolution = decision.kind === DecisionKind.Cards ? this.#cardChoice(decision)
                : { kind: ResolutionChoiceKind.Option, player: this.players[decision.player],
                    sourceName: decision.sourceName, prompt: "", options: [], submit: () => {} };
            this.events.emit(new GameEvent_RequestResolutionChoice(this.#resolution, this.players[decision.chooser]));
        }
    }

    #projectCue(cue: BoardCue): GameRecord | undefined {
        switch (cue.type) {
            case GameRecordType.CoinFlipped:
                return { ...cue, player: this.players[cue.player] };
            case GameRecordType.CardRevealed: {
                const owner = this.players[cue.player];
                const zone = this.#zone(owner, cue.zone);
                const card = this.#cards.get(cue.card)?.object ?? projectCard(cue.card, owner, zone, undefined, cue.name).object;
                return { type: cue.type, card, name: cue.name, faceDownDescription: cue.faceDownDescription };
            }
            case GameRecordType.BecomesTapped:
            case GameRecordType.BecomesUntapped:
            case GameRecordType.TurnedFaceUp: {
                const permanent = this.#permanent(cue.card);
                return permanent && { type: cue.type, permanent };
            }
            case GameRecordType.PhasedIn:
            case GameRecordType.PhasedOut: {
                const permanent = this.#permanent(cue.card);
                return permanent && { type: cue.type, permanent, tapped: cue.tapped };
            }
            case GameRecordType.Attacks: {
                const attacker = this.#permanent(cue.attacker);
                return attacker && { ...cue, attacker, defender: this.players[cue.defender] };
            }
            case GameRecordType.BecomesBlockedBy: {
                const attacker = this.#permanent(cue.attacker), blocker = this.#permanent(cue.blocker);
                return attacker && blocker && { ...cue, attacker, blocker, attackerController: attacker.controller };
            }
            case GameRecordType.DamageDealt: {
                const source = this.#cards.get(cue.source)?.object;
                const recipient = this.#target(cue.recipient);
                if (!source || !(recipient instanceof Player || recipient instanceof Permanent)) return;
                return { type: cue.type, source, sourceName: source.displayName, sourceTypes: source.types,
                    recipient, amount: cue.amount, cause: new GameEvent_DealDamage(source, recipient, cue.amount, cue.damageKind) };
            }
        }
    }

    #playCues(cues: readonly BoardCueBatch[]) {
        const moves = new Map<number, number>();
        if (this.#lastCue === undefined) this.#lastCue = cues.at(-1)?.id ?? 0;
        for (const batch of cues) {
            if (batch.id <= this.#lastCue) continue;
            this.#lastCue = batch.id;
            for (const cue of batch.cues)
                if (cue.type === GameRecordType.ZoneChanged) moves.set(cue.to, moves.get(cue.from) ?? cue.from);
            this.events.records.publish(batch.cues.map(cue => this.#projectCue(cue)).filter(Boolean), []);
        }
        return moves;
    }

    update(frame: GameSnapshot, root: UIRoot) {
        const previousStep = this.currentStepIndex;
        const previousTurn = this.turnNumber;
        const previousStack = this.stack.objects.filter(object => object instanceof StackAbility);
        const losing = this.players.map(player => player.lossReason);
        const previous = this.#placed;
        if (frame.view.step !== previousStep) this.events.emit(new GameEvent_StepEnd(this.currentTurnPlayer(), previousStep));
        this.#frame = frame;
        this.events.revision++;
        this.#placed = this.#renderCards(frame);
        this.#syncCombat(frame);
        const opening = !previous.size && frame.view.step === StepIndex.OpeningHand;
        this.dealingOpeningHands = opening;
        const moves = this.#playCues(frame.cues ?? []);
        this.#displayPositions(root, previous, this.#placed, opening, moves);
        root.refreshBoardPiles();
        for (const ability of previousStack)
            if (!this.stack.objects.includes(ability)) this.events.emit(new GameEvent_StackAbilityChanged(ability, false));
        for (const ability of this.stack.objects)
            if (ability instanceof StackAbility && !previousStack.includes(ability))
                this.events.emit(new GameEvent_StackAbilityChanged(ability, true));
        this.#syncDecision(root, frame.decision);
        if (frame.view.turn !== previousTurn) this.events.records.startTurn(this.currentTurnPlayer());
        this.events.emit(GameEventType.PriorityChanged);
        if (frame.view.step !== previousStep) this.events.emit(GameEventType.StepStart);
        for (const player of this.players)
            if (player.lossReason !== undefined && losing[player.id] === undefined) this.events.records.publish([
                { type: GameRecordType.PlayerLost, player, reason: player.lossReason },
            ], []);
        this.dealingOpeningHands = false;
    }
}
