import * as PIXI from "pixi.js";
import { DropShadowFilter } from "pixi-filters";

import { CardKind } from "@engine/Card";
import type { GameEvent_StackAbilityChanged } from "@engine/events/GameEvent_StackAbilityChanged";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { Spell,type StackAbility } from "@engine/GameObject";
import type { Stack } from "@engine/Stack";
import UICard from "@ui/UICard";
import { CARD_HEIGHT,CARD_WIDTH } from "@ui/cardDimensions";
import { pixi,type default as UIRoot } from "@ui/UIRoot";
import { removeItem } from "@utility/arrayUtility";
import { UIZone } from "@ui/UIZone";

const CARD_OFFSET_X = 28;
const CARD_OFFSET_Y = 24;
const STACK_SCALE = 1.4;

class UIStackAbility extends PIXI.Container {
    constructor(readonly ability: StackAbility) {
        super();
        const frame = new PIXI.Graphics()
            .roundRect(-CARD_WIDTH / 2, -CARD_HEIGHT / 2, CARD_WIDTH, CARD_HEIGHT, 8)
            .fill(0x142b32)
            .stroke({ color: 0x83bfb6, width: 1.5 })
            .moveTo(-CARD_WIDTH / 2 + 9, -CARD_HEIGHT / 2 + 30)
            .lineTo(CARD_WIDTH / 2 - 9, -CARD_HEIGHT / 2 + 30)
            .stroke({ color: 0x54726d, width: 1 });
        const source = new PIXI.Text({
            text: ability.source.name,
            style: { fontFamily: "system-ui", fontSize: 11, fontWeight: "600", fill: 0xe6eee9 },
        });
        source.position.set(-CARD_WIDTH / 2 + 9, -CARD_HEIGHT / 2 + 7);
        if (source.width > CARD_WIDTH - 18)
            source.scale.set((CARD_WIDTH - 18) / source.width);

        const type = new PIXI.Text({
            text: "Ability",
            style: { fontFamily: "system-ui", fontSize: 17, fill: 0x83e6de },
        });
        type.anchor.set(0.5);
        this.addChild(frame, source, type);
        this.hitArea = new PIXI.Rectangle(-CARD_WIDTH / 2, -CARD_HEIGHT / 2, CARD_WIDTH, CARD_HEIGHT);
        this.eventMode = "static";
        this.interactiveChildren = false;
    }
}

export class UIStack extends UIZone<PIXI.Container> {
    private readonly order: (UICard | UIStackAbility)[] = [];
    private readonly abilities = new Map<StackAbility, UIStackAbility>();
    private readonly status = document.createElement("p");

    // undefined between choices, null for choices without a resolving spell.
    private choiceSpell?: Spell | null;

    constructor(private readonly stack: Stack, private readonly root: UIRoot, schedule = (apply: () => void) => apply()) {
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
        gameEventManager.onPerformed(GameEventType.RequestResolutionChoice, () => {
            const resolving = stack.resolvingObject;
            schedule(() => {
                this.choiceSpell = resolving instanceof Spell ? resolving : null;
                this.layout();
            });
        });
        gameEventManager.onPerformed(GameEventType.SubmitResolutionChoice, () => schedule(() => {
            this.choiceSpell = undefined;
            this.layout();
        }));
        gameEventManager.onPerformed(GameEventType.StackAbilityChanged, (event: GameEvent_StackAbilityChanged) => schedule(() => {
            if (event.onStack) {
                const view = new UIStackAbility(event.ability);
                this.abilities.set(event.ability, view);
                this.addChild(view);
                this.order.push(view);
            } else {
                const view = this.abilities.get(event.ability);
                if (view) {
                    removeItem(this.order, view);
                    view.destroy({ children: true });
                }
                this.abilities.delete(event.ability);
            }
            this.update();
        }));
        this.layout();
    }

    override addCard(card: UICard, origin?: PIXI.PointData) {
        super.addCard(card, origin);
        this.order.push(card);
        if (!origin)
            card.position.set(0);
        this.update();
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
        this.position.set(choosing ? width * 0.22 : width / 2, height / 2);
        const scale = Math.max(0.01, Math.min(STACK_SCALE, width / 300, height / 320));
        this.scale.set(scale);

        const views = this.order.filter(view => {
            view.visible = !choosing || (view instanceof UICard && view.object === this.choiceSpell);
            if (!view.visible && view instanceof UICard) view.clearPreview();
            return view.visible;
        });
        this.visible = views.length > 0 && !(this.stack.isResolving && this.root.targetingBoardOnly);
        this.eventMode = choosing ? "none" : "auto";
        if (!this.visible)
            for (const view of views) if (view instanceof UICard) view.clearPreview();
        const gaps = Math.max(1, views.length - 1);
        const dx = Math.min(CARD_OFFSET_X, (width / scale * 0.68 - CARD_WIDTH) / gaps);
        const dy = Math.min(CARD_OFFSET_Y, (height / scale * 0.62 - CARD_HEIGHT) / gaps);
        const middle = (views.length - 1) / 2;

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
        this.layout();
        const names = this.order.map(view => view instanceof UIStackAbility ? `${view.ability.source.displayName}'s ability`
            : view.card.kind === CardKind.SpellCopy ? `Copy of ${view.object.displayName}` : view.object.displayName);
        this.status.textContent = names.length ? `Stack, top first. ${names.reverse().join(", ")}.` : "";
    }
}
