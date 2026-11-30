import * as PIXI from "pixi.js";

import { PlayerAction_DeclareAttacker,PlayerAction_DeclareBlocker } from "@engine/actions";
import playerActionManager,{ getTargetTypeKey,TargetType,TargetTypesMap } from "@engine/actions/PlayerActionManager";
import type { Characteristics } from "@engine/effects/Layers";
import { type CardObject,Permanent } from "@engine/GameObject";
import { game } from "@engine/Game";
import { PlayerAction_PlayCard } from "@engine/actions/PlayerAction_PlayCard";
import { Battlefield,Hand } from "@engine/Zone";
import { showCustomContextMenu } from "@ui/contextMenu";
import type { BattlefieldCardGroup } from "@ui/UIBattlefield";
import { UICardPowerToughness } from "@ui/UICardPowerToughness";
import { UICardTypeLine } from "@ui/UICardTypeLine";
import { pixi,uiRoot,UITargeter } from "@ui/UIRoot";
import { loadImageFromExternalUrl } from "@utility/imageUtility";
import { autobind } from "@utility/typeUtility";
import { GlowFilter } from "pixi-filters";
import { type CardDef,CardType } from "~/defs";

export const CARD_WIDTH = 125;
export const CARD_HEIGHT = 175;
const COPY_PREVIEW_GAP = 12;
const PREVIEW_MARGIN = 8;
const ATTACK_ANGLE = 10;
const DRAG_THRESHOLD = 6;

export default class UICard extends PIXI.Container {
    get card() { return this.object.card; }
    public readonly art = new PIXI.Sprite();
    public battlefieldDrop?: PIXI.Point;
    public battlefieldGroup?: BattlefieldCardGroup;

    private readonly artwork = new PIXI.Container();
    private readonly halo = new PIXI.Sprite();
    private face?: Readonly<CardDef>;
    private stopWatchingPermanent?: () => void;
    private copyIcon?: PIXI.Graphics;
    private originalFace?: PIXI.Sprite;
    private powerToughness?: UICardPowerToughness;
    private rulesBox?: PIXI.Container;
    private rulesLabel?: PIXI.Text;
    private counterLabel?: PIXI.Text;
    private displayedCounters?: CardObject["counters"];
    private typeLine?: UICardTypeLine;
    private focusOutline?: PIXI.Graphics;
    private glowFilter?: GlowFilter;

    private resting = { x: 0, y: 0, angle: 0 };
    private hovered = false;
    private motion = 0.65;
    private combatRole: 'attack' | 'block' | null = null;
    private combatTarget: UICard | undefined;
    private combatColour?: number | null;
    private combatStartedAt = 0;
    private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    private press?: { pointerId: number; origin: PIXI.Point; dragging: boolean };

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

    constructor(public object: CardObject) {
        super();

        uiRoot.registerCard(this);

        this.art.anchor.set(0.5);
        this.art.width = CARD_WIDTH;
        this.art.height = CARD_HEIGHT;
        this.halo.anchor.set(0.5);
        this.halo.visible = false;
        // Filter only the glow. The card face renders directly at canvas resolution.
        this.artwork.addChild(this.halo, this.art);
        this.addChild(this.artwork);
        this.setObject(object);

        // The artwork can move independently of the card's interactive footprint.
        this.hitArea = new PIXI.Rectangle(-CARD_WIDTH / 2, -CARD_HEIGHT / 2, CARD_WIDTH, CARD_HEIGHT);
        this.eventMode = 'static';
        this.interactiveChildren = false;
        this.cursor = 'pointer';
        this.on('pointerover', () => this.setHovered(true));
        this.on('pointerout', () => this.setHovered(false));
        this.on('pointerdown', this.onMouseDown);
        this.on('pointerup', this.onMouseUp);
        this.on('pointerupoutside', this.onMouseUpOutside);
        this.onRender = this.render;
    }

    setObject(object: CardObject) {
        this.stopWatchingPermanent?.();
        this.stopWatchingPermanent = undefined;
        this.object = object;
        if (object instanceof Permanent)
            this.stopWatchingPermanent = object.onControlOrAttachmentChanged(() => this.syncBattlefieldGroup(object));
        this.updateFace(object);
    }

    private updateFace(object: CardObject) {
        const face = object instanceof Permanent ? object.printedFace : object.def;
        if (this.face !== face) {
            this.face = face;
            this.powerToughness?.destroy({ children: true });
            this.typeLine?.destroy({ children: true });
            this.powerToughness = undefined;
            this.typeLine = undefined;
            this.art.texture = this.halo.texture = PIXI.Texture.EMPTY;
            loadImageFromExternalUrl(face.image_url).then(texture => {
                if (texture && !this.destroyed && this.face === face)
                    this.art.texture = this.halo.texture = texture;
            });
        }

        if (!(object instanceof Permanent && object.isCopy)) {
            this.copyIcon?.destroy();
            this.originalFace?.destroy();
            this.copyIcon = undefined;
            this.originalFace = undefined;
            return;
        }
        if (this.copyIcon)
            return;

        // Two overlapping card outlines remain legible at the battlefield's resting scale.
        this.copyIcon = this.artwork.addChild(new PIXI.Graphics()
            .circle(0, 0, 11).fill(0x17384a).stroke({ color: 0x9de5e5, width: 1 })
            .roundRect(-5, -6, 7, 9, 1).stroke({ color: 0x9de5e5, width: 1.4 })
            .roundRect(-2, -3, 7, 9, 1).fill(0x17384a).stroke({ color: 0xffffff, width: 1.4 }));
        const original = this.originalFace = this.artwork.addChild(new PIXI.Sprite());
        original.anchor.set(0.5);
        original.visible = false;
        original.eventMode = "none";
        loadImageFromExternalUrl(object.card.def.image_url).then(texture => {
            if (texture && !original.destroyed)
                original.texture = texture;
        });
    }

    private syncBattlefieldGroup(permanent: Permanent) {
        const group = this.battlefieldGroup;
        if (!group)
            return;
        const host = uiRoot.getCardView(permanent.attachedTo)?.battlefieldGroup;
        if (host && host !== group) {
            group.battlefield.removeCard(this);
            host.addCard(this);
        } else if (group.permanent === this && permanent.zone !== group.battlefield.zone) {
            uiRoot.playerToUIPlayer.get(permanent.controller)?.battlefield.takeGroup(group);
        }
    }

    private setHovered(hovered: boolean) {
        if (hovered && this.battlefieldGroup?.dragging)
            return;

        this.hovered = hovered;
        if (this.press?.dragging)
            return;

        if (hovered && this.object.zone !== game.stack)
            uiRoot.cardOverlay.attach(this.artwork);
        else if (this.artwork.parentRenderLayer)
            uiRoot.cardOverlay.detach(this.artwork);
    }

    public clearPreview() {
        this.hovered = false;
        if (this.artwork.parentRenderLayer)
            uiRoot.cardOverlay.detach(this.artwork);
    }

    private updatePowerToughness(base: Readonly<Characteristics>) {
        const { object, art } = this;
        if (!(object instanceof Permanent) || !(object.zone instanceof Battlefield)
            || !base.types.includes(CardType.Creature)
            || art.texture === PIXI.Texture.EMPTY) {
            if (this.powerToughness)
                this.powerToughness.visible = false;
            return;
        }

        const { power, toughness } = object.getPowerToughness(base);
        // 120.6 and 302.7: Marked damage is tracked separately from the creature's actual toughness.
        const remainingToughness = toughness - object.damageTaken;
        const damaged = object.damageTaken > 0;
        const printed = this.face;
        const printedCapsule = printed.types.includes(CardType.Creature);
        const show = !printedCapsule || damaged || power !== printed.power || remainingToughness !== printed.toughness;
        if (this.powerToughness)
            this.powerToughness.visible = show;
        if (!show)
            return;

        this.powerToughness ??= this.artwork.addChildAt(
            new UICardPowerToughness(printed, CARD_WIDTH, CARD_HEIGHT),
            2,
        );
        this.powerToughness.setStats(power, remainingToughness, base, damaged);
        this.powerToughness.scale.set(art.width / CARD_WIDTH, art.height / CARD_HEIGHT);
    }

    private updateCounters() {
        const counters = this.object.counters;
        if (this.displayedCounters !== counters) {
            this.displayedCounters = counters;
            if (counters.size) {
                this.counterLabel ??= this.artwork.addChild(new PIXI.Text({ resolution: 3, style: {
                    fontFamily: "Arial, sans-serif", fontSize: 12, fontWeight: "bold", fill: 0xffffff,
                    stroke: { color: 0x19171c, width: 3 },
                } }));
                this.counterLabel.text = Array.from(counters, ([kind, count]) => `${count} × ${kind}`).join("\n");
            }
            if (this.counterLabel) this.counterLabel.visible = counters.size > 0;
        }
        if (this.counterLabel?.visible) {
            this.counterLabel.position.set(-this.art.width * 0.42, -this.art.height * 0.22);
            this.counterLabel.scale.set(this.art.width / CARD_WIDTH);
        }
    }

    private updateRulesText({ rulesText }: Readonly<Characteristics>) {
        const show = rulesText !== this.face.oracle_text && this.art.texture !== PIXI.Texture.EMPTY;
        if (this.rulesBox) this.rulesBox.visible = show;
        if (!show) return;

        if (!this.rulesBox) {
            const box = this.rulesBox = this.artwork.addChild(new PIXI.Container());
            box.eventMode = "none";
            // Fit inside the rules box of the 30th Anniversary frame, above the P/T capsule.
            box.addChild(new PIXI.Graphics().roundRect(-54, 20, 108, 48, 1.5).fill(0xf4f1e8));
            this.rulesLabel = box.addChild(new PIXI.Text({ resolution: 4, style: {
                fontFamily: "Georgia, serif", fontSize: 6.5, fill: 0x183553, wordWrap: true, wordWrapWidth: 102,
            } }));
            this.rulesLabel.position.set(-51, 22);
        }
        if (this.rulesLabel.text !== rulesText) {
            this.rulesLabel.text = rulesText;
            this.rulesLabel.scale.set(1);
            this.rulesLabel.scale.set(Math.min(1, 44 / this.rulesLabel.height));
        }
        this.rulesBox.scale.set(this.art.width / CARD_WIDTH, this.art.height / CARD_HEIGHT);
    }

    private updateTypeLine({ types, subtypes }: Readonly<Characteristics>) {
        const { art } = this;
        if (art.texture === PIXI.Texture.EMPTY)
            return;

        const def = this.face;
        const printedSubtypes = def.subtypes ?? [];
        const show = types.length !== def.types.length || types.some(type => !def.types.includes(type))
            || subtypes.length !== printedSubtypes.length
            || subtypes.some(subtype => !printedSubtypes.includes(subtype));
        if (this.typeLine)
            this.typeLine.visible = show;
        if (!show)
            return;

        this.typeLine ??= this.artwork.addChildAt(new UICardTypeLine(art.texture, CARD_WIDTH, CARD_HEIGHT), 2);
        this.typeLine.setTypes(types, subtypes, def);
        this.typeLine.scale.set(art.width / CARD_WIDTH, art.height / CARD_HEIGHT);
    }

    @autobind
    private render() {
        if (this.object instanceof Permanent && (this.face !== this.object.printedFace || this.object.isCopy !== !!this.copyIcon))
            this.updateFace(this.object);
        const ease = 0.18;
        const group = this.battlefieldGroup;
        const dragging = group?.dragging ?? this.press?.dragging;
        const attackAngle = this.combatRole === 'attack' ? ATTACK_ANGLE : 0;
        const restingAngle = this.object instanceof Permanent && this.object.tapped ? 90 : this.resting.angle + attackAngle;
        if (!dragging) {
            const position = group?.permanent === this ? group.position : this.position;
            const advance = this.combatAdvance();
            position.x += (this.resting.x + advance.x - position.x) * ease;
            position.y += (this.resting.y + advance.y - position.y) * ease;
        }
        this.angle += ((dragging && !group ? 0 : restingAngle) - this.angle) * ease;

        const preview = this.hovered && !dragging && this.object.zone !== game.stack;
        const lifted = preview && this.object.zone instanceof Hand;

        this.motion += (1 - this.motion) * ease;
        const copyPreview = preview && !!this.originalFace;
        const previewScale = copyPreview
            ? Math.min(1.5, (pixi.screen.width - 2 * PREVIEW_MARGIN - COPY_PREVIEW_GAP) / (2 * CARD_WIDTH),
                (pixi.screen.height - 2 * PREVIEW_MARGIN) / CARD_HEIGHT)
            : 1.5;
        const size = (preview ? previewScale : 1) * this.motion;
        this.art.width += (CARD_WIDTH * size - this.art.width) * ease;
        this.art.height += (CARD_HEIGHT * size - this.art.height) * ease;

        const sin = Math.sin(this.rotation);
        const cos = Math.cos(this.rotation);
        if (copyPreview) {
            // Show both faces upright in screen coordinates, including on the opposing battlefield.
            const center = this.getGlobalPosition();
            const half = this.art.width / 2;
            center.x = Math.max(PREVIEW_MARGIN + half, Math.min(center.x, pixi.screen.width - PREVIEW_MARGIN - COPY_PREVIEW_GAP - 3 * half));
            center.y = Math.max(PREVIEW_MARGIN + this.art.height / 2, Math.min(center.y, pixi.screen.height - PREVIEW_MARGIN - this.art.height / 2));
            this.toLocal(center, undefined, this.artwork.position);
            const transform = this.getGlobalTransform();
            this.artwork.rotation = -Math.atan2(transform.b, transform.a);
        } else if (group?.permanent === this && group.children.length > 1) {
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
        if (!copyPreview)
            this.artwork.angle += ((lifted ? -this.angle : 0) - this.artwork.angle) * ease;
        if (this.copyIcon) {
            this.copyIcon.scale.set(this.art.width / CARD_WIDTH);
            this.copyIcon.position.set(-this.art.width / 2 + 6 * this.copyIcon.scale.x, -this.art.height / 2 + 7 * this.copyIcon.scale.y);
            this.originalFace.visible = copyPreview;
            if (copyPreview) {
                this.originalFace.width = this.art.width;
                this.originalFace.height = this.art.height;
                this.originalFace.x = this.art.width + COPY_PREVIEW_GAP;
            }
        }
        const characteristics = this.object.characteristics;
        this.updateCounters();
        this.updatePowerToughness(characteristics);
        this.updateTypeLine(characteristics);
        this.updateRulesText(characteristics);

        const selection = uiRoot.cardSelection;
        const state = selection?.stateFor(this.object);
        const hasAction = playerActionManager.cardActionsForUI.get(this.object)?.length > 0;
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

    public setCombatDisplay(role: 'attack' | 'block' | null, colour?: number | null, target?: UICard) {
        if (this.combatRole !== role || this.combatTarget !== target)
            this.combatStartedAt = performance.now();
        this.combatRole = role;
        this.combatTarget = target;
        this.combatColour = colour;
    }

    private combatAdvance(): PIXI.PointData {
        if (!this.combatRole)
            return { x: 0, y: 0 };

        // Push forward, then settle into a distinct combat position until combat ends.
        const progress = Math.min(1, (performance.now() - this.combatStartedAt) / 380);
        const pulse = this.reducedMotion.matches ? 0 : Math.sin(Math.PI * progress) * 30;
        const distance = 36 + pulse;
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

            if (game.hasPendingPlayerInput) {
                this.cancelPress();
                return;
            }

            if (this.battlefieldGroup && !this.battlefieldGroup.beginDrag(this, this.press.origin)) {
                this.cancelPress();
                return;
            }
            this.press.dragging = true;
            this.cursor = 'grabbing';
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
        if (event.button !== 0 || this.press)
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
            if (releasedOnCard) {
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

        if (this.object.zone instanceof Hand) {
            const action = playerActionManager.getCardActions(this.object, controller)
                .find(action => action instanceof PlayerAction_PlayCard);
            if (!action)
                return;

            this.parent.toLocal(drop, null, this.position);
            this.battlefieldDrop = drop;
            action.perform(controller);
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
        if (event.button !== 2)
            return;

        const player = game.activePlayer();
        const actions = playerActionManager.getCardActions(this.object, player)
            .filter(action => !(action instanceof PlayerAction_DeclareAttacker || action instanceof PlayerAction_DeclareBlocker));
        if (actions.length === 0)
            return;

        const turn = game.turnNumber;
        const step = game.currentStepIndex;
        const source = this.object;
        const isCurrentStep = () => this.object === source && game.turnNumber === turn && game.currentStepIndex === step && game.activePlayer() === player;

        showCustomContextMenu(event.global, actions.map(action => action.label()), index => {
            if (!isCurrentStep())
                return;

            const action = actions[index];
            if (!action.targets?.length) {
                action.perform(player);
                return;
            }

            const targetType = action.targets.reduce((type, target) => type | TargetTypesMap[getTargetTypeKey(target)], TargetType.None);

            const targeter = new UITargeter(
                this,
                targetType,
                1,
                targets => isCurrentStep() && action.targets.includes(targets[0]),
                targets => {
                    targeter.remove();
                    action.perform(player, targets);
                },
                null
            );
        }, event);
    }
}
