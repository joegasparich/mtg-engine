import { boardEvents,boardGame,onlineBoardSource } from "./boardSource";
import { Container,Graphics,Point,type PointData } from "pixi.js";
import playerActionManager,{ type ActionTarget } from "@engine/actions/PlayerActionManager";
import { CardObject,Permanent,Spell,StackAbility } from "@engine/GameObject";
import Player from "@engine/Player";
import { StepIndex } from "@engine/Step";
import { type DamageRecipient,DamageKind } from "@engine/events/GameEvent_DealDamage";
import { type GameRecord,GameRecordType } from "@engine/events/GameRecord";
import type { GameEvent_AttachPermanent } from "@engine/events/GameEvent_AttachPermanent";
import { GameEventType } from "@engine/events/GameEventManager";
import { pixi,type default as UIRoot } from "./UIRoot";
import UICard, { cardAppearance } from "./UICard";
import { CARD_HEIGHT,CARD_WIDTH } from "./cardDimensions";
import { atPlayback,type BoardAnimation } from "./animationQueue";
import { frameLayers,loadCardFace } from "./cardFace";
import { drawArrow,targetingArrowStyle } from "./drawUtility";
import { playerLifeText } from "./playerStatus";
import { CardRevealAnimation } from "./cardRevealAnimation";

type Subject = CardObject | Player;
const mulliganReturn = Symbol("mulligan return");
const fire = 0xffa45f;
const teal = 0x85ede1;

export class BoardAnimations {
    readonly layer = new Container();
    private readonly lastPositions = new WeakMap<CardObject, Point>();
    private readonly pendingReveals = new WeakMap<CardObject, CardRevealAnimation>();

    constructor(private readonly root: UIRoot) {
        this.layer.eventMode = "none";
        // A reanimated host may still be in its graveyard in the visual timeline.
        boardEvents().onGamePerformed<GameEvent_AttachPermanent>(GameEventType.AttachPermanent, ({ permanent, target }) => {
            root.animations.enqueue(atPlayback(() => {
                const attachment = root.getCardView(permanent);
                const host = root.getCardView(target)?.battlefieldGroup;
                if (attachment?.battlefieldGroup && host) host.addCard(attachment);
            }));
        });
    }

    remember(object: CardObject, position: Point) { this.lastPositions.set(object, position); }

    private position(subject: Subject, ability?: StackAbility) {
        if (subject instanceof Player) return this.root.playerStatusPosition(subject);
        const view = this.root.getCardView(subject);
        if (view?.parent) return view.animationOffset.getGlobalPosition();
        return this.root.stackAbilityPosition(ability) ?? this.lastPositions.get(subject)
            ?? this.root.zonePosition(subject.zone, subject.owner) ?? this.root.playerStatusPosition(subject.owner);
    }

    private targetPosition(target: ActionTarget) {
        if (target instanceof Player) return this.root.playerToUIPlayer.get(target)?.targetAnchor.getGlobalPosition();
        if (target instanceof StackAbility) return this.root.stackAbilityPosition(target);
        if (target instanceof CardObject) return this.root.getPileCardPosition(target) ?? this.position(target);
    }

    previewTargets(source: CardObject, targets: readonly ActionTarget[]): Promise<void> {
        return new Promise(done => {
            this.root.animations.enqueue({ duration: 500, reducedDuration: 500, start: () => {
                // A spell copy can choose new targets before its card enters the stack (CR 707.10c).
                let preview: UICard;
                if (source instanceof Spell && !source.zone && !source.retired) {
                    preview = this.layer.addChild(new UICard(source));
                    preview.eventMode = "none";
                    preview.layoutTargetPreview();
                }
                const arrows = targets.map(() => this.layer.addChild(new Graphics()));
                return t => {
                    if (t === 1) {
                        for (const arrow of arrows) arrow.destroy();
                        preview?.destroy({ children: true });
                        return;
                    }
                    const from = preview?.getGlobalPosition() ?? this.position(source);
                    targets.forEach((target, i) => {
                        const tip = this.targetPosition(target);
                        if (!from || !tip) { arrows[i].clear(); return; }
                        const start = target === source ? { x: from.x - CARD_WIDTH / 2, y: from.y } : from;
                        drawArrow(arrows[i], start, tip, targetingArrowStyle);
                    });
                };
            } });
            this.root.animations.enqueue(atPlayback(done));
        });
    }

    source(source: CardObject) {
        const resolving = boardGame().stack.resolvingObject;
        const ability = resolving instanceof StackAbility && resolving.source === source ? resolving : undefined;
        this.root.animations.enqueueTogether(onlineBoardSource ? undefined : playerActionManager.manaPaymentFor(source), { duration: 240, reducedDuration: 140, start: reduced => {
            const view = this.root.getCardView(source);
            const position = this.position(source, ability);
            if (!position) return;
            const rim = this.layer.addChild(new Graphics());
            return t => {
                const center = view?.parent ? view.getGlobalPosition() : position;
                const transform = view?.parent && view.getGlobalTransform();
                rim.position.copyFrom(center);
                rim.rotation = transform ? Math.atan2(transform.b, transform.a) : 0;
                rim.scale.set(transform ? Math.hypot(transform.a, transform.b) : 1);
                const pad = reduced ? 3 : 2 + t * 6;
                rim.clear().roundRect(-CARD_WIDTH / 2 - pad, -CARD_HEIGHT / 2 - pad, CARD_WIDTH + 2 * pad, CARD_HEIGHT + 2 * pad, 10)
                    .stroke({ width: 4, color: teal, alpha: reduced ? 0.9 : 1 - t });
                if (t === 1) rim.destroy();
            };
        } });
    }

    batch(records: readonly GameRecord[]) {
        const only = records.length === 1 ? records[0] : undefined;
        if (only?.type === GameRecordType.ZoneChanged) {
            const player = only.newObject.owner;
            if (boardGame().dealingOpeningHands && only.oldZone === player.library && only.newZone === player.hand) {
                this.root.animations.enqueueOpeningDraw(player.id, this.root.zoneAnimation(only));
                return;
            }
            if (boardGame().currentStepIndex === StepIndex.OpeningHand && only.oldZone === player.hand && only.newZone === player.library) {
                this.root.animations.enqueueTogether(mulliganReturn, this.root.zoneAnimation(only));
                return;
            }
        }
        this.queueReveals(records);
        const animations: BoardAnimation[] = [];
        const attacks = new Map<Permanent, Subject[]>();
        const strikes = new Map<CardObject, Subject[]>();
        const hits = new Map<DamageRecipient, number>();
        for (const record of records) {
            switch (record.type) {
                case GameRecordType.ZoneChanged: {
                    const reveal = this.pendingReveals.get(record.oldObject);
                    if (reveal) {
                        this.pendingReveals.delete(record.oldObject);
                        reveal.continuesToZone = true;
                    }
                    animations.push(this.root.zoneAnimation(record, reveal));
                    break;
                }
                case GameRecordType.CoinFlipped:
                    animations.push(this.root.coinFlip.animation(record));
                    break;
                case GameRecordType.SpellCopied: {
                    const appearance = cardAppearance(record.copy);
                    animations.push(atPlayback(() => this.root.showCopy(record.copy, appearance)));
                    break;
                }
                case GameRecordType.TurnedFaceUp: {
                    const { permanent } = record;
                    const appearance = cardAppearance(permanent);
                    let loaded = false;
                    // Preload the public front while earlier cues play, so the flip never opens onto an empty texture.
                    void loadCardFace(appearance.face, frameLayers(appearance.face, appearance.state, permanent.card.kind))
                        .finally(() => { loaded = true; });
                    animations.push({ duration: 360, ready: reduced => reduced || loaded,
                        start: () => this.root.getCardView(permanent)?.flip(appearance) });
                    break;
                }
                case GameRecordType.BecomesTapped:
                case GameRecordType.BecomesUntapped:
                    animations.push({ duration: 190, start: () => this.root.getCardView(record.permanent)
                        ?.rotateTo(record.type === GameRecordType.BecomesTapped) });
                    break;
                case GameRecordType.PhasedOut:
                case GameRecordType.PhasedIn:
                    animations.push(atPlayback(() => this.root.getCardView(record.permanent)
                        ?.displayPhasing(record.type === GameRecordType.PhasedOut, record.tapped)));
                    break;
                case GameRecordType.Attacks:
                    attacks.set(record.attacker, [record.defender]);
                    break;
                case GameRecordType.BecomesBlockedBy:
                    this.addTarget(attacks, record.blocker, record.attacker);
                    break;
                case GameRecordType.DamageDealt:
                    hits.set(record.recipient, (hits.get(record.recipient) ?? 0) + record.amount);
                    if (record.cause.damageKind === DamageKind.Noncombat)
                        animations.push(this.projectile(record.source, record.recipient));
                    else this.addTarget(strikes, record.source, record.recipient);
                    break;
            }
        }
        for (const [source, targets] of attacks) animations.push(this.lunge(source, targets, targets[0] instanceof Player ? 90 : 40));
        const impacts = Array.from(hits, ([recipient, amount]) => this.impact(recipient, amount));
        for (const [source, targets] of strikes) {
            animations.push(this.lunge(source, targets, 58, true));
            impacts.push({ duration: 170, start: () => {
                const offset = this.root.getCardView(source)?.animationOffset;
                if (!offset) return;
                const from = offset.position.clone();
                return t => { offset.position.set(from.x * (1 - t), from.y * (1 - t)); };
            } });
        }
        const payment = !onlineBoardSource && only?.type === GameRecordType.BecomesTapped ? playerActionManager.manaPaymentFor(only.permanent) : undefined;
        this.root.animations.enqueueTogether(payment, ...animations);
        this.root.animations.enqueue(...impacts);
    }

    private queueReveals(records: readonly GameRecord[]) {
        const revealed = records.filter(record => record.type === GameRecordType.CardRevealed);
        if (!revealed.length) return;
        const arrivals: BoardAnimation[] = [];
        const returns: BoardAnimation[] = [];
        revealed.forEach((record, index) => {
            const { card } = record;
            let zone = card.physicalZone;
            if (!zone) {
                // A face-down card can be revealed in the same batch in which it leaves its zone.
                for (const outcome of records) {
                    if (outcome.type === GameRecordType.ZoneChanged && outcome.oldObject === card) zone = outcome.oldZone;
                    if (outcome.type === GameRecordType.ObjectLeftGame && outcome.object === card) zone = outcome.zone;
                }
            }
            const reveal = new CardRevealAnimation(record, () => {
                const view = this.root.getCardView(card);
                if (view?.parent) return { view, transform: view.getGlobalTransform() };
                const transform = this.root.pileTransform(zone, card.owner);
                if (transform) return { transform };
            });
            this.pendingReveals.set(card, reveal);
            arrivals.push(reveal.reveal(this.layer, pixi.screen, index, revealed.length));
            returns.push(reveal.returnToOrigin(() => {
                if (this.pendingReveals.get(card) === reveal) this.pendingReveals.delete(card);
            }));
        });
        this.root.animations.enqueue(...arrivals);
        this.root.animations.enqueue(...returns);
    }

    private addTarget<T extends CardObject>(map: Map<T, Subject[]>, source: T, target: Subject) {
        const targets = map.get(source);
        if (targets) targets.push(target);
        else map.set(source, [target]);
    }

    private lunge(source: CardObject, targets: Subject[], reach: number, holdAtImpact = false): BoardAnimation {
        return { duration: 240, start: () => {
            const view = this.root.getCardView(source);
            if (!view?.parent) return;
            const points = targets.map(target => target instanceof Player
                ? this.targetPosition(target) : this.position(target)).filter(Boolean);
            if (!points.length) return;
            const center = new Point();
            for (const point of points) { center.x += point.x / points.length; center.y += point.y / points.length; }

            return t => {
                const delta = view.toLocal(center);
                const scale = Math.min(0.35, reach / Math.max(1, Math.hypot(delta.x, delta.y)));
                const k = scale * (holdAtImpact ? t * t : Math.sin(Math.PI * t));
                view.animationOffset.position.set(delta.x * k, delta.y * k);
            };
        } };
    }

    private projectile(source: CardObject, recipient: Subject): BoardAnimation {
        const resolving = boardGame().stack.resolvingObject;
        const ability = resolving instanceof StackAbility && resolving.source === source ? resolving : undefined;
        return { duration: 280, start: () => {
            const from = this.position(source, ability), to = this.position(recipient);
            if (!from || !to) return;
            const bolt = this.layer.addChild(new Graphics());
            const point = (t: number): PointData => ({
                x: from.x + (to.x - from.x) * t,
                y: from.y + (to.y - from.y) * t - Math.sin(t * Math.PI) * 24,
            });
            return t => {
                const tail = point(Math.max(0, t - 0.15)), head = point(t);
                bolt.clear().moveTo(tail.x, tail.y).lineTo(head.x, head.y).stroke({ width: 5, color: fire, alpha: 0.8 })
                    .circle(head.x, head.y, 5).fill(0xffedb5);
                if (t === 1) bolt.destroy();
            };
        } };
    }

    private impact(recipient: DamageRecipient, amount: number): BoardAnimation {
        const appearance = recipient instanceof Permanent ? cardAppearance(recipient) : undefined;
        const status = recipient instanceof Player ? playerLifeText(recipient) : undefined;
        return { duration: 170, reducedDuration: 120, start: reduced => {
            const clear = recipient instanceof Player ? this.root.showPlayerImpact(recipient, status) : undefined;
            if (recipient instanceof Permanent) this.root.getCardView(recipient)?.present(appearance);
            const point = this.position(recipient);
            if (!point) { clear?.(); return; }
            const ring = this.layer.addChild(new Graphics());
            return t => {
                ring.position.copyFrom(this.position(recipient) ?? point);
                const radius = reduced ? 24 : 12 + t * 30 + Math.min(10, amount);
                ring.clear().circle(0, 0, radius).stroke({ color: fire, width: reduced ? 3 : 5 * (1 - t), alpha: reduced ? 0.9 : 1 - t });
                if (t === 1) { ring.destroy(); clear?.(); }
            };
        } };
    }
}
