import { boardCanSee,boardEvents,onlineBoardSource } from "./boardSource";
import * as PIXI from "pixi.js";
import { DropShadowFilter } from "pixi-filters";

import { CardKind } from "@engine/Card";
import { faceDownCreature } from "@engine/effects/Layers";
import type { GameEvent_StackAbilityChanged } from "@engine/events/GameEvent_StackAbilityChanged";
import { GameEventType } from "@engine/events/GameEventManager";
import { Spell,type StackAbility } from "@engine/GameObject";
import type Player from "@engine/Player";
import type { Stack } from "@engine/Stack";
import UICard from "@ui/UICard";
import { CARD_HEIGHT,CARD_WIDTH,HOVER_SCALE } from "@ui/cardDimensions";
import { fitCardPreview,PREVIEW_MARGIN } from "@ui/cardPreviewLayout";
import { createFaceCanvas,faceValues,frameLayers,loadCardFace } from "@ui/cardFace";
import { displayRulesText } from "@ui/cardRulesText";
import { pixi,type default as UIRoot } from "@ui/UIRoot";
import { removeItem } from "@utility/arrayUtility";
import { UIZone } from "@ui/UIZone";
import { BoardCardPreview } from "@ui/dom/boardCardPreview";

const CARD_OFFSET_X = 28;
const CARD_OFFSET_Y = 24;
const STACK_GAP = 12;

class UIStackAbility extends PIXI.Container {
    readonly sourceName: string;
    readonly rulesText: string;
    private readonly face = new PIXI.Container();
    private readonly hoverPreview = new BoardCardPreview();
    private sprite?: PIXI.Sprite;

    constructor(readonly object: StackAbility, viewer: Player | null, private readonly overlay: PIXI.RenderLayer) {
        super();
        const { source } = object;
        const visible = boardCanSee(viewer, source, source.physicalZone?.kind);
        this.sourceName = visible ? source.displayName : "Hidden source";
        this.rulesText = displayRulesText(object.ability.getRulesText());
        const left = -CARD_WIDTH / 2 + 9;
        const top = -CARD_HEIGHT / 2;
        const frame = new PIXI.Graphics()
            .roundRect(-CARD_WIDTH / 2, top, CARD_WIDTH, CARD_HEIGHT, 8)
            .fill(0x142b32)
            .stroke({ color: 0x83bfb6, width: 1.5 })
            .roundRect(left, top + 30, CARD_WIDTH - 18, CARD_HEIGHT - 40, 4)
            .fill(0xffdf79);
        const name = new PIXI.Text({
            text: this.sourceName,
            style: { fontFamily: "system-ui", fontSize: 11, fontWeight: "600", fill: 0xe6eee9 },
        });
        name.position.set(left, top + 7);
        if (name.width > CARD_WIDTH - 18)
            name.scale.set((CARD_WIDTH - 18) / name.width);

        const rules = new PIXI.Text({
            text: this.rulesText || "Ability",
            style: { fontFamily: "system-ui", fontSize: 11, fill: 0x211c18,
                wordWrap: true, wordWrapWidth: CARD_WIDTH - 28, breakWords: true },
        });
        rules.anchor.set(0.5);
        rules.y = 10;
        if (rules.height > CARD_HEIGHT - 50) rules.scale.set((CARD_HEIGHT - 50) / rules.height);
        this.face.addChild(frame, name, rules);
        this.addChild(this.face);
        this.hitArea = new PIXI.Rectangle(-CARD_WIDTH / 2, -CARD_HEIGHT / 2, CARD_WIDTH, CARD_HEIGHT);
        this.eventMode = "static";
        this.interactiveChildren = false;
        this.on("pointerover", () => {
            this.overlay.attach(this.face);
            this.onRender = () => this.renderPreview();
        });
        this.on("pointerout", () => this.clearPreview());
        this.on("removed", () => this.clearPreview());

        // Capture the public source face before the stack entry reaches animation playback.
        if (!visible || source.faceDown) return;
        const state = source.characteristics;
        const def = state.definition;
        if (def === faceDownCreature) return;
        const values = faceValues(def, state);
        void loadCardFace(def, frameLayers(def, state, source.card.kind)).then(image => {
            if (!image || this.destroyed) return;
            const canvas = createFaceCanvas();
            image.draw(canvas, values, this.rulesText);
            const texture = PIXI.Texture.from(canvas, true);
            const sprite = this.sprite = new PIXI.Sprite(texture);
            sprite.anchor.set(0.5);
            sprite.width = CARD_WIDTH;
            sprite.height = CARD_HEIGHT;
            this.face.removeChildren().forEach(child => child.destroy());
            this.face.addChild(sprite);
            this.once("destroyed", () => texture.destroy(true));
        });
    }

    private renderPreview() {
        const scale = HOVER_SCALE / this.parent.scale.x;
        this.face.position.set(0);
        this.face.scale.set(scale);
        const bounds = this.face.getBounds();
        const fitted = fitCardPreview(pixi.screen, bounds);
        this.face.scale.set(scale * fitted.scale);
        this.toLocal({ x: fitted.left + fitted.width / 2, y: fitted.top + fitted.height / 2 }, undefined, this.face.position);
        if (this.sprite) this.hoverPreview.show(this.sprite);
    }

    clearPreview() {
        this.onRender = null;
        this.face.position.set(0);
        this.face.scale.set(1);
        if (this.face.parentRenderLayer) this.overlay.detach(this.face);
        this.hoverPreview.hide();
    }
}

export class UIStack extends UIZone<PIXI.Container> {
    private readonly order: (UICard | UIStackAbility)[] = [];
    private readonly abilities = new Map<StackAbility, UIStackAbility>();
    private readonly status = document.createElement("p");

    // undefined between choices, null for choices without a resolving spell.
    private choiceSpell?: Spell | null;

    constructor(private readonly stack: Stack, private readonly root: UIRoot, schedule = (apply: () => void) => apply(),
        private readonly lifeTotalsBounds?: () => Pick<DOMRect, "top" | "right">) {
        super(stack);
        this.sortableChildren = true;
        this.visible = false;
        // Cast the shadow from the rendered stack so it follows cards throughout their arrival.
        const shadow = new DropShadowFilter({ offset: { x: 8, y: 36 }, color: 0x020e13, alpha: 0.58, blur: 8, quality: 3 });
        shadow.resolution = 'inherit';
        shadow.antialias = 'inherit';
        this.filters = [shadow];

        this.status.className = "visually-hidden";
        this.status.setAttribute("role", "status");
        document.body.append(this.status);
        boardEvents().onPerformed(GameEventType.RequestResolutionChoice, () => {
            const resolving = stack.resolvingObject;
            schedule(() => {
                this.choiceSpell = resolving instanceof Spell ? resolving : null;
                this.layout();
            });
        });
        boardEvents().onPerformed(GameEventType.SubmitResolutionChoice, () => schedule(() => {
            this.choiceSpell = undefined;
            this.layout();
        }));
        boardEvents().onPerformed(GameEventType.StackAbilityChanged, (event: GameEvent_StackAbilityChanged) => {
            const entering = event.onStack ? new UIStackAbility(event.ability, this.root.viewingPlayer, this.root.cardOverlay) : undefined;
            schedule(() => {
                if (entering) {
                    this.abilities.set(event.ability, entering);
                    this.addChild(entering);
                    this.order.push(entering);
                } else {
                    const view = this.abilities.get(event.ability);
                    if (view) {
                        removeItem(this.order, view);
                        view.destroy({ children: true });
                    }
                    this.abilities.delete(event.ability);
                }
                this.update();
            });
        });
        this.layout();
    }

    override addCard(card: UICard, origin?: PIXI.PointData) {
        this.order.push(card);
        this.update();
        // Convert the origin after layout places and scales the stack.
        super.addCard(card, origin);
        if (!origin)
            card.position.set(0);
    }

    override removeCard(card: UICard) {
        super.removeCard(card);
        removeItem(this.order, card);
        card.visible = true;
        card.zIndex = 0;
        this.update();
    }

    abilityPosition(ability?: StackAbility) { return this.abilities.get(ability)?.getGlobalPosition(); }

    layout() {
        const { width, height } = pixi.screen;
        const choosing = this.choiceSpell !== undefined;
        const views = this.order.filter(view => {
            view.visible = !choosing || (view instanceof UICard && view.object === this.choiceSpell);
            if (!view.visible) view.clearPreview();
            return view.visible;
        });
        this.visible = views.length > 0 && !(this.stack.isResolving && this.root.targetingBoardOnly);
        this.eventMode = choosing ? "none" : "auto";
        if (!this.visible)
            for (const view of views) view.clearPreview();

        const life = this.visible && !choosing ? this.lifeTotalsBounds?.() : undefined;
        const centerWidth = Math.min(Math.max(1, width - 2 * PREVIEW_MARGIN), Math.max(width * 0.68, CARD_WIDTH * HOVER_SCALE));
        const centerHeight = Math.min(Math.max(1, height - 2 * PREVIEW_MARGIN), Math.max(height * 0.62, CARD_HEIGHT * HOVER_SCALE));
        const aboveHeight = life ? Math.max(1, life.top - 2 * STACK_GAP) : centerHeight;
        const sideLeft = life ? life.right + STACK_GAP : width;
        const sideWidth = width - sideLeft - PREVIEW_MARGIN;
        const fitScale = (availableWidth: number, availableHeight: number) =>
            Math.min(HOVER_SCALE, availableWidth / CARD_WIDTH, availableHeight / CARD_HEIGHT);
        // Use the side of the life totals if it can display a larger card.
        const beside = fitScale(sideWidth, centerHeight) > fitScale(centerWidth, aboveHeight);
        const spaceX = beside ? sideWidth : centerWidth;
        const spaceY = beside ? centerHeight : aboveHeight;
        const scale = fitScale(spaceX, spaceY);
        const gaps = Math.max(1, views.length - 1);
        const dx = Math.max(0, Math.min(CARD_OFFSET_X, (spaceX / scale - CARD_WIDTH) / gaps));
        const dy = Math.max(0, Math.min(CARD_OFFSET_Y, (spaceY / scale - CARD_HEIGHT) / gaps));
        const middle = Math.max(0, (views.length - 1) / 2);
        const halfWidth = (CARD_WIDTH / 2 + middle * dx) * scale;
        const halfHeight = (CARD_HEIGHT / 2 + middle * dy) * scale;
        const centerX = beside ? sideLeft + sideWidth / 2 : width / 2;
        this.position.set(choosing ? Math.min(centerX, Math.max(width * 0.22, PREVIEW_MARGIN + halfWidth)) : centerX,
            life && !beside ? life.top - STACK_GAP - halfHeight : height / 2);
        this.scale.set(scale);

        // 405.2: The most recently added object is on top of the stack.
        views.forEach((view, index) => {
            const x = (index - middle) * dx;
            const y = (index - middle) * dy;
            view.zIndex = index;
            if (view instanceof UICard)
                view.layout(x, y);
            else
                view.position.set(x, y);
        });
    }

    private update() {
        if (onlineBoardSource) {
            const positions = new Map(this.stack.objects.map((object, index) => [object.id, index]));
            this.order.sort((first, second) => (positions.get(first.object.id) ?? this.stack.objects.length)
                - (positions.get(second.object.id) ?? this.stack.objects.length));
        }
        this.layout();
        const names = this.order.map(view => view instanceof UIStackAbility ? `${view.sourceName}'s ability. ${view.rulesText}`.trim()
            : view.card.kind === CardKind.SpellCopy ? `Copy of ${view.object.displayName}` : view.object.displayName);
        this.status.textContent = names.length ? `Stack, top first. ${names.reverse().join("\n")}` : "";
    }
}
