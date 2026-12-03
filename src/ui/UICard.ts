import { boardCanInspect,boardCanSee,boardGame,onlineBoardSource } from "./boardSource";
import * as PIXI from "pixi.js";

import { previewSpellPayment } from "@engine/spellPaymentPreview";
import { ActionKind } from "@engine/PlayerDecision";
import { actionMenu } from "./playerInput";
import { faceDownCreature,type Characteristics } from "@engine/effects/Layers";
import { type CardObject,Permanent } from "@engine/GameObject";
import { CardKind } from "@engine/Card";
import gameEventManager from "@engine/events/GameEventManager";
import { Hand,ZoneKind } from "@engine/Zone";
import { UIKeywordReminders } from "./UIKeywordReminders";
import { showCustomContextMenu } from "@ui/contextMenu";
import type { BattlefieldCardGroup } from "@ui/UIBattlefield";
import { type CardFace,createFaceCanvas,faceValues,frameKey,frameLayers,loadCardBack,loadCardFace,sameFace } from "@ui/cardFace";
import { pixi,uiRoot } from "@ui/UIRoot";
import { autobind } from "@utility/typeUtility";
import { GlowFilter } from "pixi-filters";
import { type CardDef,CardType,isBasicLand } from "~/defs";
import { CARD_HEIGHT,CARD_WIDTH,HOVER_SCALE } from "./cardDimensions";
import { fitCardPreview,PREVIEW_MARGIN } from "./cardPreviewLayout";
import { BoardCardPreview } from "./dom/boardCardPreview";
import { CardScoreBadge,cardScoreLabel } from "./CardScoreBadge";

const COPY_PREVIEW_GAP = 12;
const TILT_ANGLE = 10;
const DRAG_THRESHOLD = 6;

// Capture the public face at the outcome, before another instruction can change this object.
export function cardAppearance(object: CardObject, zone = object.physicalZone?.kind, state = object.characteristics) {
    const permanent = object instanceof Permanent ? object : undefined;
    return { state, zone, faceDown: object.faceDown, face: permanent?.printedFace ?? state.definition,
        phasedOut: object.phasedOut, tapped: permanent?.tapped ?? false,
        damage: permanent?.damageTaken ?? 0, counters: object.counters };
}
export type CardAppearance = ReturnType<typeof cardAppearance>;

export default class UICard extends PIXI.Container {
    get card() { return this.object.card; }
    public readonly art = new PIXI.Sprite();
    public battlefieldDrop?: PIXI.Point;
    public battlefieldGroup?: BattlefieldCardGroup;

    private appearance: CardAppearance;
    private travelling = false;
    private turning = false;
    readonly animationOffset = new PIXI.Container();
    private readonly artwork = new PIXI.Container();
    private readonly reminders = new UIKeywordReminders();
    private readonly hoverPreview = new BoardCardPreview();
    private readonly halo = new PIXI.Sprite();
    private showingBack = false;
    private face?: Readonly<CardDef>;
    private frame?: string;
    private stopWatchingPermanent?: () => void;
    private copyIcon?: PIXI.Graphics;
    private originalFace?: PIXI.Sprite;
    private printedImage?: CardFace;
    private reminderState?: Readonly<Characteristics>;
    private displayedState?: Readonly<Characteristics>;
    private displayedDamage?: number;
    private displayedValues?: ReturnType<typeof faceValues>;
    // Pixi can keep a source in a cached draw batch after a sprite switches textures.
    // Reuse this canvas for the lifetime of the card view.
    private liveTexture?: PIXI.Texture;
    private counterLabel?: PIXI.Text;
    private scoreBadge?: CardScoreBadge;
    private displayedCounters?: CardObject["counters"];
    private focusOutline?: PIXI.Graphics;
    private glowFilter?: GlowFilter;

    private resting = { x: 0, y: 0, angle: 0 };
    private hovered = false;
    private motion = 0.65;
    private combatRole: 'attack' | 'block' | null = null;
    private combatTarget?: PIXI.Container;
    private combatColour?: number | null;
    private readonly paymentDrags = new Set<UICard>();
    private press?: { pointerId: number; origin: PIXI.Point; dragging: boolean; clearDropHighlight?: () => void; manaSources?: UICard[] };

    layoutTargetPreview() {
        const x = Math.max(CARD_WIDTH / 2 + 6, pixi.screen.width * 0.22);
        const y = pixi.screen.height / 2;
        this.layout(x, y);
        this.position.set(x, y);
    }

    public layout(x: number, y: number, angle = 0) {
        this.resting = { x, y, angle };
    }

    private updateHighlight(colour: number | null) {
        this.halo.visible = colour !== null && this.art.texture !== PIXI.Texture.EMPTY;
        if (!this.halo.visible)
            return;

        if (!this.glowFilter) {
            this.glowFilter = new GlowFilter({
                color: colour,
                distance: 20,
                outerStrength: 2,
                quality: 0.5,
                knockout: true,
            });
            this.glowFilter.resolution = 'inherit';
            this.glowFilter.antialias = 'inherit';
            this.halo.filters = [this.glowFilter];
        } else if (this.glowFilter.color !== colour) {
            this.glowFilter.color = colour;
        }
    }

    constructor(public object: CardObject, appearance = cardAppearance(object)) {
        super();

        this.art.anchor.set(0.5);
        this.art.width = CARD_WIDTH;
        this.art.height = CARD_HEIGHT;
        this.halo.anchor.set(0.5);
        this.halo.visible = false;
        // Filter only the glow. The card face renders directly at canvas resolution.
        this.artwork.addChild(this.halo, this.art);
        this.addChild(this.animationOffset);
        this.animationOffset.addChild(this.artwork);
        this.setObject(object, appearance);

        // The artwork can move independently of the card's interactive footprint.
        this.hitArea = new PIXI.Rectangle(-CARD_WIDTH / 2, -CARD_HEIGHT / 2, CARD_WIDTH, CARD_HEIGHT);
        this.eventMode = 'static';
        this.interactiveChildren = false;
        this.cursor = 'pointer';
        this.on('pointerover', () => this.setHovered(true));
        this.on('pointerout', () => this.setHovered(false));
        this.on("removed", () => this.clearPreview());
        this.once("destroyed", () => {
            this.reminders.hide();
            this.hoverPreview.hide();
            this.stopWatchingPermanent?.();
            if (this.art.texture === this.liveTexture) this.art.texture = PIXI.Texture.EMPTY;
            this.liveTexture?.destroy(true);
            this.liveTexture = undefined;
        });
        this.on('pointerdown', this.onMouseDown);
        this.on('pointerup', this.onMouseUp);
        this.on('pointerupoutside', this.onMouseUpOutside);
        this.onRender = this.render;
    }

    setObject(object: CardObject, appearance = cardAppearance(object)) {
        this.stopWatchingPermanent?.();
        this.stopWatchingPermanent = undefined;
        this.object = object;
        if (object instanceof Permanent)
            this.stopWatchingPermanent = object.onControlOrAttachmentChanged(() => this.syncBattlefieldGroup(object));
        this.present(appearance);
    }

    present(appearance: CardAppearance) {
        this.appearance = appearance;
        this.updateFace(this.object, appearance.state);
    }

    displayPhasing(phasedOut: boolean, tapped: boolean) {
        this.leaveZone();
        this.appearance = { ...this.appearance, phasedOut, tapped };
    }

    flip(appearance: CardAppearance) {
        this.clearPreview();
        let revealed = false;
        return (progress: number) => {
            this.animationOffset.scale.x = Math.max(0.015, Math.abs(Math.cos(progress * Math.PI)));
            if (progress >= 0.5 && !revealed) {
                revealed = true;
                this.present(appearance);
            }
        };
    }

    rotateTo(tapped: boolean) {
        const from = this.angle;
        const to = tapped ? 90 : this.resting.angle;
        this.appearance = { ...this.appearance, tapped };
        this.turning = true;
        return (progress: number) => {
            this.angle = from + (to - from) * (progress * progress * (3 - 2 * progress));
            this.turning = progress < 1;
        };
    }

    moveIntoPlace(origin?: PIXI.Matrix) {
        const item = this.battlefieldGroup?.permanent === this ? this.battlefieldGroup : this;
        const from = item.position.clone();
        const parent = this.parent.getGlobalTransform();
        const startScale = origin ? Math.hypot(origin.a, origin.b) / Math.hypot(parent.a, parent.b) : 0.86;
        const endAngle = this.appearance.tapped ? 90 : this.resting.angle;
        const startAngle = origin ? (Math.atan2(origin.b, origin.a) - Math.atan2(parent.b, parent.a)) * 180 / Math.PI : endAngle;
        const angleDelta = ((endAngle - startAngle + 540) % 360) - 180;
        this.travelling = true;
        return (progress: number) => {
            const t = 1 - (1 - progress) ** 3;
            item.position.set(from.x + (this.resting.x - from.x) * t, from.y + (this.resting.y - from.y) * t);
            // A small lift also makes a land played at the exact drag position visibly settle.
            this.scale.set(startScale + (1 - startScale) * t + Math.sin(Math.PI * progress) * 0.065);
            if (!this.turning) this.angle = progress === 1 ? endAngle : startAngle + angleDelta * t;
            this.travelling = progress < 1;
            if (!this.travelling && this.object instanceof Permanent && !this.object.retired)
                this.syncBattlefieldGroup(this.object);
        };
    }

    moveToPile(from: PIXI.Matrix, to: PIXI.Matrix, arrive: () => void) {
        this.travelling = true;
        const rotation = Math.atan2(from.b, from.a);
        const startScale = Math.hypot(from.a, from.b);
        return (progress: number) => {
            const t = progress * progress * (3 - 2 * progress);
            this.position.set(from.tx + (to.tx - from.tx) * t, from.ty + (to.ty - from.ty) * t);
            this.rotation = rotation * (1 - t);
            this.scale.set(startScale + (to.a - startScale) * t);
            if (progress === 1) {
                this.travelling = false;
                this.removeFromParent();
                this.scale.set(1);
                arrive();
            }
        };
    }

    private get concealed() {
        return !boardCanSee(uiRoot?.viewingPlayer, this.object, this.appearance.zone);
    }

    private get hideFace() {
        if (uiRoot?.showOpponentHand && this.appearance.zone === ZoneKind.Hand) return false;
        return this.concealed;
    }

    private updateFace(object: CardObject, state: Readonly<Characteristics>) {
        if (this.hideFace) {
            if (!this.showingBack) {
                this.showingBack = true;
                this.leaveZone();
                this.face = undefined;
                this.printedImage = undefined;
                this.displayedState = undefined;
                this.art.texture = this.halo.texture = PIXI.Texture.EMPTY;
                this.copyIcon?.destroy();
                this.originalFace?.destroy();
                this.copyIcon = undefined;
                this.originalFace = undefined;
                void loadCardBack().then(texture => {
                    if (texture && this.showingBack && !this.destroyed)
                        this.art.texture = this.halo.texture = texture;
                });
            }
            return;
        }
        this.showingBack = false;
        const inspect = this.appearance.faceDown &&
            (this.hovered || boardGame().isOver) && boardCanInspect(uiRoot?.viewingPlayer, object);
        const face = inspect ? object.card.def : this.appearance.face;
        const layers = frameLayers(face, inspect ? undefined : state, object.card.kind);
        const key = frameKey(layers);
        if (this.face !== face || this.frame !== key) {
            if (this.face !== face) {
                this.printedImage = undefined;
                this.art.texture = this.halo.texture = PIXI.Texture.EMPTY;
            }
            this.face = face;
            this.frame = key;
            loadCardFace(face, layers).then(image => {
                if (image && !this.destroyed && this.face === face && this.frame === key) {
                    this.printedImage = image;
                    this.displayedState = undefined;
                    this.displayedValues = undefined;
                    this.halo.texture = image.texture;
                    this.updateDisplayedFace(this.appearance.state);
                }
            });
        }

        const isCopy = !this.appearance.faceDown && ((object instanceof Permanent && object.isCopy) || object.card.kind === CardKind.SpellCopy);
        if (isCopy === !!this.copyIcon) return;
        if (!isCopy) {
            this.copyIcon?.destroy();
            this.originalFace?.destroy();
            this.copyIcon = undefined;
            this.originalFace = undefined;
            return;
        }
        // Two overlapping card outlines remain legible at the battlefield's resting scale.
        this.copyIcon = this.artwork.addChild(new PIXI.Graphics()
            .circle(0, 0, 11).fill(0x17384a).stroke({ color: 0x9de5e5, width: 1 })
            .roundRect(-5, -6, 7, 9, 1).stroke({ color: 0x9de5e5, width: 1.4 })
            .roundRect(-2, -3, 7, 9, 1).fill(0x17384a).stroke({ color: 0xffffff, width: 1.4 }));
        if (!(object instanceof Permanent)) return;
        const original = this.originalFace = this.artwork.addChild(new PIXI.Sprite());
        original.anchor.set(0.5);
        original.visible = false;
        original.eventMode = "none";
        loadCardFace(object.card.def, frameLayers(object.card.def, undefined, object.card.kind)).then(image => {
            if (image && !original.destroyed)
                original.texture = image.texture;
        });
    }

    syncBattlefieldGroup(permanent: Permanent) {
        const group = this.battlefieldGroup;
        if (!group || this.travelling || permanent.retired)
            return;
        const host = uiRoot.getCardView(permanent.attachedTo)?.battlefieldGroup;
        if (host && host !== group) {
            host.addCard(this);
        } else if (group.permanent === this && permanent.physicalZone !== group.battlefield.zone) {
            uiRoot.playerToUIPlayer.get(permanent.controller)?.battlefield.takeGroup(group);
        }
    }

    private setHovered(hovered: boolean) {
        if (hovered && (this.hideFace || this.battlefieldGroup?.dragging))
            return;

        this.hovered = hovered;
        if (!hovered) {
            this.hideReminders();
            this.hoverPreview.hide();
        }
        if (this.press?.dragging)
            return;

        if (hovered)
            uiRoot.cardOverlay.attach(this.artwork);
        else if (this.artwork.parentRenderLayer)
            uiRoot.cardOverlay.detach(this.artwork);
    }

    private hideReminders() {
        this.reminderState = undefined;
        this.reminders.hide();
    }

    public clearPreview() {
        this.hovered = false;
        this.hideReminders();
        this.hoverPreview.hide();
        if (this.artwork.parentRenderLayer)
            uiRoot.cardOverlay.detach(this.artwork);
    }

    freezeForBoardChoice() {
        this.leaveZone();
        this.updateFace(this.object, this.appearance.state);
        const render = this.onRender;
        this.onRender = null;
        this.art.width = CARD_WIDTH;
        this.art.height = CARD_HEIGHT;
        // Hover and focus decorations can still have the enlarged preview's dimensions.
        this.updateHighlight(null);
        if (this.focusOutline) this.focusOutline.visible = false;
        if (this.originalFace) this.originalFace.visible = false;
        this.updateCounters();
        return () => { this.onRender = render; };
    }

    private updateDisplayedFace(state: Readonly<Characteristics>) {
        const image = this.printedImage;
        if (!image) return;
        if (this.appearance.faceDown && this.face !== faceDownCreature) {
            this.art.texture = image.texture;
            return;
        }
        // CR 120.6: Marked damage changes the displayed remaining toughness only.
        const damage = this.appearance.damage;
        if (this.displayedState === state && this.displayedDamage === damage) return;
        this.displayedState = state;
        this.displayedDamage = damage;
        const values = faceValues(this.face, state, damage);
        if (sameFace(this.displayedValues, values)) return;
        this.displayedValues = values;
        if (sameFace(image.values, values)) {
            this.art.texture = image.texture;
            return;
        }
        if (!this.liveTexture) {
            this.liveTexture = PIXI.Texture.from(createFaceCanvas(), true);
            this.liveTexture.source.autoGenerateMipmaps = true;
        }
        image.draw(this.liveTexture.source.resource, values);
        this.liveTexture.source.update();
        this.art.texture = this.liveTexture;
    }

    private updateCounters() {
        const counters = this.appearance.counters;
        if (this.displayedCounters !== counters) {
            this.displayedCounters = counters;
            if (counters.size) {
                this.counterLabel ??= this.artwork.addChild(new PIXI.Text({ resolution: 3, style: {
                    fontFamily: "Arial, sans-serif", fontSize: 12, fontWeight: "bold", fill: 0xffffff,
                    stroke: { color: 0x19171c, width: 3 },
                } }));
                this.counterLabel.text = Array.from(counters, ([kind, count]) => `${count} × ${kind}`).join("\n");
            }
        }
        if (this.counterLabel) this.counterLabel.visible = !this.showingBack && counters.size > 0 && this.face !== faceDownCreature;
        if (this.counterLabel?.visible) {
            this.counterLabel.position.set(-this.art.width * 0.42, -this.art.height * 0.22);
            this.counterLabel.scale.set(this.art.width / CARD_WIDTH);
        }
    }

    private updateScoreBadge(label: string, preview: boolean) {
        const visible = !!label && !preview && this.art.texture !== PIXI.Texture.EMPTY;
        if (visible) {
            this.scoreBadge ??= this.artwork.addChild(new CardScoreBadge());
            this.scoreBadge.place(label, this.art, !!this.battlefieldGroup && this.battlefieldGroup.permanent !== this);
        }
        if (this.scoreBadge) this.scoreBadge.visible = visible;
    }

    @autobind
    private render() {
        if (!this.object.retired && !uiRoot?.animations?.busy) {
            const states = onlineBoardSource ? undefined : gameEventManager.effects.layers.settledSnapshot(gameEventManager.revision);
            this.appearance = cardAppearance(this.object, this.object.physicalZone?.kind, states?.get(this.object));
        }
        this.artwork.alpha = this.appearance.phasedOut ? 0.5 : 1;
        this.eventMode = this.object.phasedOut ? "none" : "static";
        const characteristics = this.appearance.state;
        this.updateFace(this.object, characteristics);
        const ease = 0.18;
        const group = this.battlefieldGroup;
        if (group?.permanent === this) group.updateTypes(characteristics.types);
        const dragging = group?.dragging ?? this.press?.dragging;
        const tilt = this.combatRole === 'attack' || this.paymentDrags.size > 0 ? TILT_ANGLE : 0;
        const restingAngle = this.appearance.tapped ? 90 : this.resting.angle + tilt;
        if (!dragging && !this.travelling) {
            const position = group?.permanent === this ? group.position : this.position;
            const advance = this.combatAdvance();
            position.x += (this.resting.x + advance.x - position.x) * ease;
            position.y += (this.resting.y + advance.y - position.y) * ease;
        }
        if (!this.turning && !this.travelling) this.angle += ((dragging && !group ? 0 : restingAngle) - this.angle) * ease;

        const preview = !this.showingBack && this.hovered && !dragging && !this.travelling;
        const lifted = preview && this.object.zone instanceof Hand;
        if (preview) {
            if (this.reminderState !== characteristics) this.reminders.update(this.object);
            this.reminderState = characteristics;
        } else this.hideReminders();

        this.motion += (1 - this.motion) * ease;
        const copyPreview = preview && !this.appearance.faceDown && this.face !== faceDownCreature && !!this.originalFace;
        const widthAvailable = pixi.screen.width - 2 * PREVIEW_MARGIN - this.reminders.reservedWidth - (copyPreview ? COPY_PREVIEW_GAP : 0);
        const heightAvailable = pixi.screen.height - 2 * PREVIEW_MARGIN;
        const previewScale = Math.min(HOVER_SCALE, Math.max(1, widthAvailable) / ((copyPreview ? 2 : 1) * CARD_WIDTH),
            Math.max(1, heightAvailable) / CARD_HEIGHT);
        const transform = preview ? this.animationOffset.getGlobalTransform() : undefined;
        const boardScale = transform ? Math.hypot(transform.a, transform.b) : 1;
        const maxSize = preview ? previewScale / boardScale : Infinity;
        const size = (preview ? maxSize : 1) * this.motion;
        // Clamp immediately after a resize while the hover animation catches up.
        this.art.width = Math.min(CARD_WIDTH * maxSize, this.art.width + (CARD_WIDTH * size - this.art.width) * ease);
        this.art.height = Math.min(CARD_HEIGHT * maxSize, this.art.height + (CARD_HEIGHT * size - this.art.height) * ease);

        const sin = Math.sin(this.rotation);
        const cos = Math.cos(this.rotation);
        if (group?.permanent === this && group.children.length > 1) {
            // Keep the expanded face clear of the Aura title strips, even on a tapped or tilted host.
            const extraWidth = Math.max(0, this.art.width - CARD_WIDTH);
            const extraHeight = Math.max(0, this.art.height - CARD_HEIGHT);
            const offset = (extraWidth * Math.abs(sin) + extraHeight * Math.abs(cos)) / 2;
            this.artwork.position.set(offset * sin, offset * cos);
        } else {
            // Rotate the lift back into zone coordinates so a hand preview moves straight up.
            const lift = lifted ? -95 : 0;
            this.artwork.x += (lift * sin - this.artwork.x) * ease;
            this.artwork.y += (lift * cos - this.artwork.y) * ease;
        }
        if (transform) {
            this.artwork.rotation = -Math.atan2(transform.b, transform.a);
        } else {
            this.artwork.rotation = 0;
        }
        if (preview) {
            const bounds = this.art.getBounds();
            const width = copyPreview ? bounds.width * 2 + COPY_PREVIEW_GAP : bounds.width;
            const { left, top } = fitCardPreview(pixi.screen, {
                left: bounds.left, top: bounds.top, width, height: bounds.height,
            });
            const shift = left - bounds.left + this.reminders.place(left, top, width);
            if (shift || top !== bounds.top) {
                const center = this.artwork.getGlobalPosition();
                center.x += shift;
                center.y += top - bounds.top;
                this.animationOffset.toLocal(center, undefined, this.artwork.position);
            }
        }
        if (this.copyIcon) {
            this.copyIcon.scale.set(this.art.width / CARD_WIDTH);
            this.copyIcon.position.set(-this.art.width / 2 + 6 * this.copyIcon.scale.x, -this.art.height / 2 + 7 * this.copyIcon.scale.y);
            if (this.originalFace) this.originalFace.visible = copyPreview;
            if (copyPreview) {
                this.originalFace.width = this.art.width;
                this.originalFace.height = this.art.height;
                this.originalFace.x = this.art.width + COPY_PREVIEW_GAP / boardScale;
            }
        }
        this.updateCounters();
        this.updateDisplayedFace(characteristics);
        let scoreLabel = "";
        if (uiRoot.showThreatScores && !this.showingBack && !this.appearance.phasedOut) {
            const threat = this.appearance.zone === ZoneKind.Battlefield
                ? uiRoot.visibleThreatAssessment?.permanents[this.object.id] : undefined;
            const face = this.appearance.faceDown ? this.face : characteristics.definition;
            const salt = face && face !== faceDownCreature && !isBasicLand(this.appearance.faceDown ? face : characteristics)
                ? face.saltScore : undefined;
            scoreLabel = cardScoreLabel(threat, salt);
        }
        this.updateScoreBadge(scoreLabel, preview);
        if (preview) {
            this.hoverPreview.show(this.art, copyPreview ? this.originalFace : undefined,
                this.counterLabel?.visible ? this.counterLabel.text : undefined, !!this.copyIcon, scoreLabel);
        } else this.hoverPreview.hide();

        const selection = uiRoot.cardSelection;
        const state = selection?.stateFor(this.object);
        const hasAction = actionMenu()?.sources.has(this.object.id);
        const normalHighlight = this.combatColour === undefined ? (hasAction ? 0xffffff : null) : this.combatColour;
        let highlight = normalHighlight;
        if (selection) {
            highlight = null;
            if (state === 'eligible')
                highlight = 0xe3c58a;
            else if (state === 'selected' && !uiRoot.combat.isSelectingAttackers)
                highlight = 0x64f2df;
        }
        this.updateHighlight(highlight);
        if (this.halo.visible) {
            this.halo.width = this.art.width;
            this.halo.height = this.art.height;
        }

        const focused = selection?.focusedCard === this.object && document.activeElement === pixi.canvas;
        if (focused && !this.focusOutline) {
            this.focusOutline = new PIXI.Graphics().roundRect(-CARD_WIDTH / 2, -CARD_HEIGHT / 2, CARD_WIDTH, CARD_HEIGHT, 8)
                .stroke({ color: 0xffffff, width: 2 });
            this.artwork.addChild(this.focusOutline);
        }
        if (this.focusOutline) {
            this.focusOutline.visible = focused;
            this.focusOutline.width = this.art.width + 8;
            this.focusOutline.height = this.art.height + 8;
        }
    }

    public setCombatDisplay(role: 'attack' | 'block' | null, colour?: number | null, target?: PIXI.Container) {
        this.combatRole = role;
        this.combatTarget = target;
        this.combatColour = colour;
    }

    private combatAdvance(): PIXI.PointData {
        if (!this.combatRole)
            return { x: 0, y: 0 };

        const distance = 36;
        if (!this.combatTarget?.parent)
            return { x: 0, y: -distance };

        const movementZone = this.battlefieldGroup?.battlefield ?? this.parent;
        const target = movementZone.toLocal(this.combatTarget.getGlobalPosition());
        const dx = target.x - this.resting.x;
        const dy = target.y - this.resting.y;
        const length = Math.hypot(dx, dy);
        const scale = Math.min(0.24, distance / Math.max(1, length));
        return { x: dx * scale, y: dy * scale };
    }

    @autobind
    private onDrag(event: PIXI.FederatedPointerEvent) {
        if (!this.press || event.pointerId !== this.press.pointerId)
            return;

        if (!this.press.dragging) {
            const dx = event.global.x - this.press.origin.x;
            const dy = event.global.y - this.press.origin.y;
            if (Math.hypot(dx, dy) < DRAG_THRESHOLD)
                return;

            if (this.concealed || boardGame().hasPendingPlayerInput) {
                this.cancelPress();
                return;
            }

            if (this.battlefieldGroup && !this.battlefieldGroup.beginDrag(this, this.press.origin)) {
                this.cancelPress();
                return;
            }
            this.press.dragging = true;
            this.cursor = 'grabbing';
            const play = this.handPlayAction();
            if (play && !boardGame().infiniteMana && !this.object.hasType(CardType.Land)) {
                const payment = onlineBoardSource ? onlineBoardSource.paymentSources(this.object) : previewSpellPayment(this.object)?.preview.tapped;
                const sources = this.object.owner.battlefield.objects.filter(source => payment?.includes(source.id));
                this.press.manaSources = sources.map(source => uiRoot.getCardView(source)).filter(Boolean);
                for (const view of this.press.manaSources) view.paymentDrags.add(this);
            }
            const battlefield = this.battlefieldGroup?.battlefield
                ?? (play ? uiRoot.playerToUIPlayer.get(this.object.owner)?.battlefield : undefined);
            this.press.clearDropHighlight = battlefield?.highlightDropArea();
            if (!this.battlefieldGroup) {
                this.hovered = false;
                this.alpha = 0.85;
                uiRoot.cardOverlay.attach(this.artwork);
            }
        }

        if (this.battlefieldGroup)
            this.battlefieldGroup.moveDrag(event.global);
        else
            this.parent.toLocal(event.global, null, this.position);
    }

    @autobind
    private onMouseDown(event: PIXI.FederatedPointerEvent) {
        if (event.button !== 0 || this.press || this.travelling || this.object.retired
            || (this.concealed && !uiRoot.cardSelection?.stateFor(this.object)))
            return;

        this.press = { pointerId: event.pointerId, origin: event.global.clone(), dragging: false };
        if (this.object.zone instanceof Hand || this.battlefieldGroup)
            pixi.stage.on('globalpointermove', this.onDrag);
        pixi.canvas.addEventListener('pointercancel', this.onPointerCancel);
        window.addEventListener('blur', this.cancelPress);
    }

    @autobind
    private onPointerCancel(event: PointerEvent) {
        if (event.pointerId === this.press?.pointerId)
            this.cancelPress();
    }

    @autobind
    private cancelPress() {
        if (!this.press)
            return;

        for (const view of this.press.manaSources ?? []) view.paymentDrags.delete(this);
        this.press.clearDropHighlight?.();
        this.press = undefined;
        this.battlefieldGroup?.cancelDrag(this);
        pixi.stage.off('globalpointermove', this.onDrag);
        pixi.canvas.removeEventListener('pointercancel', this.onPointerCancel);
        window.removeEventListener('blur', this.cancelPress);
        this.alpha = 1;
        this.cursor = 'pointer';
        this.setHovered(false);
    }

    public leaveZone() {
        this.cancelPress();
        this.setHovered(false);
        this.artwork.position.set(0);
        this.artwork.angle = 0;
    }

    private handPlayAction() {
        if (this.object.zone instanceof Hand)
            return actionMenu()?.options.find(action => action.kind === ActionKind.Play && action.source === this.object.id);
    }

    private finishPress(event: PIXI.FederatedPointerEvent, releasedOnCard: boolean) {
        if (event.button !== 0 || !this.press || event.pointerId !== this.press.pointerId)
            return;

        const dragging = this.press.dragging;
        if (dragging && this.battlefieldGroup) {
            this.battlefieldGroup.finishDrag(event.global);
            this.cancelPress();
            return;
        }

        this.cancelPress();
        if (!dragging) {
            if (releasedOnCard && (!this.concealed || uiRoot.cardSelection?.stateFor(this.object))) {
                this.setHovered(event.pointerType !== 'touch');
                uiRoot.handleCardClick(this.object);
            }
            return;
        }

        const drop = event.global.clone();
        const controller = this.object.owner;
        const battlefield = uiRoot.playerToUIPlayer.get(controller)?.battlefield;
        if (!battlefield?.containsDrop(drop))
            return;

        const action = this.handPlayAction();
        if (action) {
            this.parent.toLocal(drop, null, this.position);
            this.battlefieldDrop = drop;
            action.select();
            if (this.object.zone instanceof Hand)
                this.battlefieldDrop = undefined;
        }
    }

    @autobind
    private onMouseUpOutside(event: PIXI.FederatedPointerEvent) {
        this.finishPress(event, false);
    }

    @autobind
    private onMouseUp(event: PIXI.FederatedPointerEvent) {
        this.finishPress(event, true);
        if (event.button !== 2 || this.concealed)
            return;

        const actions = actionMenu()?.options.filter(action => action.source === this.object.id
            && (action.kind === ActionKind.Play || action.kind === ActionKind.Activate));
        if (actions?.length)
            showCustomContextMenu(event.global, actions.map(action => action.label), index => actions[index].select(), event);
    }
}
