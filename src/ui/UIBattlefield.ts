import { Container,Graphics,Polygon,type PointData } from "pixi.js";

import { Battlefield } from "@engine/Zone";
import UICard from "@ui/UICard";
import { CARD_HEIGHT,CARD_WIDTH } from "@ui/cardDimensions";
import { pixi,uiRoot } from "@ui/UIRoot";
import { UIZone } from "@ui/UIZone";
import { CardType } from "~/defs";

const AURA_TITLE_OFFSET = 28;
const FIRST_LAND_GROUP_SIZE = 5;
enum Row { Lands, Other, Creatures }
enum LandSide { Left, Right }

function battlefieldRow(types: readonly CardType[]) {
    if (types.includes(CardType.Creature)) return Row.Creatures;
    return types.includes(CardType.Land) ? Row.Lands : Row.Other;
}

export class BattlefieldCardGroup extends Container<UICard> {
    private drag?: { view: UICard; offset: PointData };
    row: Row;
    slotX = 0;
    landSide?: LandSide;

    constructor(public battlefield: UIBattlefield, readonly permanent: UICard) {
        super();
        this.row = battlefieldRow(permanent.object.types);
        this.addCard(permanent);
    }

    get dragging() { return Boolean(this.drag); }

    updateTypes(types: readonly CardType[]) {
        const row = battlefieldRow(types);
        if (this.row === row) return;
        this.row = row;
        this.landSide = undefined;
        this.battlefield.updatePositions();
    }

    addCard(view: UICard) {
        if (view.battlefieldGroup === this) return;
        view.battlefieldGroup?.battlefield.removeCard(view);
        view.battlefieldGroup = this;
        this.addChildAt(view, 0);
        this.layoutAuras();
        if (this.parent) this.battlefield.updatePositions();
    }

    removeCard(view: UICard) {
        view.leaveZone();
        view.battlefieldGroup = undefined;
        this.removeChild(view);
        // Keep remaining Auras in place for their exit animations if the permanent left first.
        if (this.permanent.parent === this)
            this.layoutAuras();
    }

    private layoutAuras() {
        for (let i = this.children.length - 1, offset = 0; i >= 0; i--) {
            const view = this.children[i];
            if (view === this.permanent) {
                view.position.set(0);
                continue;
            }

            offset += AURA_TITLE_OFFSET;
            view.layout(0, -offset);
            view.position.set(0, -offset);
        }
    }

    beginDrag(view: UICard, origin: PointData) {
        if (this.drag)
            return false;

        const start = this.battlefield.toLocal(origin);
        this.drag = { view, offset: { x: this.x - start.x, y: this.y - start.y } };
        for (const member of this.children)
            member.clearPreview();
        this.alpha = 0.85;
        uiRoot.cardOverlay.attach(this);
        return true;
    }

    moveDrag(point: PointData) {
        const local = this.battlefield.toLocal(point);
        this.position.set(local.x + this.drag.offset.x, local.y + this.drag.offset.y);
    }

    finishDrag(point: PointData) {
        if (this.battlefield.containsDrop(point)) {
            this.moveDrag(point);
            this.battlefield.placeInRow(this, this.x);
        }
    }

    cancelDrag(view: UICard) {
        if (this.drag?.view !== view)
            return;

        this.drag = undefined;
        this.alpha = 1;
        uiRoot.cardOverlay.detach(this);
    }
}

export class UIBattlefield extends UIZone<BattlefieldCardGroup> {
    areaWidth?: number;
    areaDepth?: number;
    private get widthAvailable() { return this.areaWidth ?? pixi.screen.width; }
    private get depthAvailable() { return this.areaDepth ?? pixi.screen.height / 2; }
    private handInset = CARD_HEIGHT + 30;
    private handHalfWidth = CARD_WIDTH / 2;

    constructor(battlefield: Battlefield) {
        super(battlefield);
    }

    private get rowStart() {
        return Math.min(this.handInset + 16, this.depthAvailable * 0.72);
    }

    private get flankInnerX() {
        return Math.min(this.handHalfWidth + 12, this.widthAvailable * 0.40);
    }

    private get flankOuterY() {
        // Leave the outer corners available for the piles and player controls.
        return this.rowStart * 0.52;
    }

    private get dropArea() {
        const halfWidth = this.widthAvailable / 2;
        const front = -this.depthAvailable;
        const back = -this.flankOuterY;
        const x = this.flankInnerX;
        const y = -this.rowStart;
        return new Polygon(-halfWidth, front, halfWidth, front, halfWidth, back,
            x, back, x, y, -x, y, -x, back, -halfWidth, back);
    }

    containsDrop(point: PointData) {
        const local = this.toLocal(point);
        return this.dropArea.contains(local.x, local.y);
    }

    highlightDropArea() {
        const highlight = new Graphics();
        highlight.eventMode = "none";
        pixi.stage.addChildAt(highlight, 0);
        const draw = () => {
            const points = this.dropArea.points;
            const outline = [];
            for (let i = 0; i < points.length; i += 2)
                outline.push(this.toGlobal({ x: points[i], y: points[i + 1] }));
            highlight.clear().poly(outline)
                .fill({ color: 0x83e6de, alpha: 0.12 })
                .stroke({ color: 0x83e6de, alpha: 0.8, width: 2, alignment: 1 });
        };
        draw();
        pixi.renderer.on("resize", draw);
        return () => {
            pixi.renderer.off("resize", draw);
            highlight.destroy();
        };
    }

    addCard(uiCard: UICard, origin?: PointData) {
        const drop = uiCard.battlefieldDrop;
        uiCard.battlefieldDrop = undefined;
        const group = new BattlefieldCardGroup(this, uiCard);
        this.addChild(group);
        const start = origin ?? drop;
        if (start)
            this.toLocal(start, null, group.position);
        else
            group.position.set(this.widthAvailable * 0.35, -200);

        if (drop) this.placeInRow(group, this.toLocal(drop).x);
        else this.updatePositions();
    }

    takeGroup(group: BattlefieldCardGroup) {
        for (const card of group.children)
            card.leaveZone();
        const previous = group.battlefield;
        this.addChild(group);
        group.battlefield = this;
        group.landSide = undefined;
        previous.updatePositions();
        this.updatePositions();
    }

    placeInRow(group: BattlefieldCardGroup, x: number) {
        if (group.row === Row.Lands) group.landSide = x < 0 ? LandSide.Left : LandSide.Right;
        const peers = this.children.filter((child): child is BattlefieldCardGroup =>
            child instanceof BattlefieldCardGroup && child.row === group.row && child.landSide === group.landSide
            && child.permanent.parent === child);
        const rank = peers.filter(peer => peer !== group && peer.slotX < x).length;
        this.setChildIndex(group, this.getChildIndex(peers[rank]));
        this.updatePositions();
    }

    private layoutLands(lands: BattlefieldCardGroup[]) {
        if (!lands.length) return;
        const flanks: BattlefieldCardGroup[][] = [[], []];
        const counts = [0, 0];
        for (const land of lands)
            if (land.landSide !== undefined) counts[land.landSide]++;
        // The opponent's battlefield is rotated, so local right is screen left.
        const mirrored = this.getGlobalTransform().a < 0;
        const screenLeft = mirrored ? LandSide.Right : LandSide.Left;
        const screenRight = mirrored ? LandSide.Left : LandSide.Right;
        for (const land of lands) {
            if (land.landSide === undefined) {
                const preferLeft = counts[screenLeft] < FIRST_LAND_GROUP_SIZE || counts[screenLeft] <= counts[screenRight];
                land.landSide = preferLeft ? screenLeft : screenRight;
                counts[land.landSide]++;
            }
            flanks[land.landSide].push(land);
        }

        // Reserve the full width of a tapped land at the screen edge.
        const outerCenter = Math.max(0, this.widthAvailable / 2 - 16 - CARD_HEIGHT / 2);
        const auraHeight = (Math.max(...lands.map(group => group.children.length)) - 1) * AURA_TITLE_OFFSET;
        const y = -Math.max(CARD_HEIGHT / 2, this.flankOuterY + 1, this.rowStart - CARD_HEIGHT / 2 - auraHeight);
        flanks.forEach((flank, side) => {
            // Keep a strip of each land exposed even when the hand fills most of the flank.
            const gaps = Math.max(0, flank.length - 1);
            const spread = Math.min(gaps * 12, outerCenter / 2);
            const innerCenter = Math.min(this.flankInnerX + CARD_HEIGHT / 2, outerCenter - spread);
            const spacing = Math.min(CARD_WIDTH * 0.46, (outerCenter - innerCenter) / Math.max(1, gaps));
            const first = side === LandSide.Left ? -innerCenter - gaps * spacing : innerCenter;
            flank.forEach((group, i) => {
                group.slotX = first + i * spacing;
                group.zIndex = 0;
                group.permanent.layout(group.slotX, y);
            });
        });
    }

    updatePositions(handInset = this.handInset, handHalfWidth = this.handHalfWidth) {
        this.handInset = handInset;
        this.handHalfWidth = handHalfWidth;
        const rows: BattlefieldCardGroup[][] = [[], [], []];
        for (const group of this.children)
            if (group instanceof BattlefieldCardGroup && group.permanent.parent === group) rows[group.row].push(group);

        this.layoutLands(rows[Row.Lands]);
        // Only the two rows above the hand share the depth up to combat.
        const upperRows = [rows[Row.Other], rows[Row.Creatures]];
        const near = this.rowStart;
        const centerInset = rows[Row.Creatures].length ? 56 : 12;
        const depth = Math.max(1, this.depthAvailable - near - centerInset);
        const width = Math.max(1, this.widthAvailable - 32);
        const heights = upperRows.map(row => row.length
            ? CARD_HEIGHT + (Math.max(...row.map(group => group.children.length)) - 1) * AURA_TITLE_OFFSET + 12 : 0);
        const naturalDepth = heights[0] + heights[1];
        if (!naturalDepth) return;
        // Pack the slots closer together when space is tight. The cards keep their full size.
        const depthRatio = Math.min(1, depth / naturalDepth);
        const spare = depth - naturalDepth * depthRatio;
        let edge = near;
        upperRows.forEach((row, index) => {
            if (!row.length) return;
            // Use the tapped width when possible and leave a selectable strip even in narrow seats.
            const span = Math.max(1, width - CARD_HEIGHT);
            const spacing = Math.min(CARD_HEIGHT + 10, span / Math.max(1, row.length - 1));
            const y = -(edge + spare * index + (CARD_HEIGHT / 2 + 6) * depthRatio);
            row.forEach((group, i) => {
                group.slotX = (i - (row.length - 1) / 2) * spacing;
                // Draw the nearer row over the creature row so both rows expose their titles.
                group.zIndex = group.row === Row.Other ? 2 : 1;
                group.permanent.layout(group.slotX, y);
            });
            edge += heights[index] * depthRatio;
        });
    }

    removeCard(uiCard: UICard) {
        const group = uiCard.battlefieldGroup;
        group.removeCard(uiCard);
        if (!group.children.length)
            group.destroy();
        this.updatePositions();
    }
}
