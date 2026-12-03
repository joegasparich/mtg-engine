import { Container,Matrix,Sprite,Texture } from "pixi.js";
import type { CardRevealed } from "@engine/events/GameRecord";
import type { BoardAnimation } from "./animationQueue";
import { createFaceCanvas,faceValues,frameLayers,loadCardBack,loadCardFace,sameFace } from "./cardFace";
import { CARD_HEIGHT,CARD_WIDTH } from "./cardDimensions";
import { BoardCardPreview } from "./dom/boardCardPreview";
import type UICard from "./UICard";

export const REVEAL_TRAVEL_MS = 280;
const REVEAL_SCALE = 1.8;
const holdMS = 1000;

type RevealOrigin = { transform: Matrix; view?: UICard };
type Draw = (progress: number) => void;

function displayTransform(screen: { width: number; height: number }, index: number, count: number) {
    const columns = Math.min(count, 4);
    const rows = Math.ceil(count / columns);
    const gap = Math.min(10, screen.width / (2 * (columns + 1)), screen.height / (2 * (rows + 1)));
    const scale = Math.min(REVEAL_SCALE, (screen.width - gap * (columns + 1)) / (columns * CARD_WIDTH),
        (screen.height - gap * (rows + 1)) / (rows * CARD_HEIGHT));
    const row = Math.floor(index / columns);
    const cardsInRow = Math.min(columns, count - row * columns);
    const x = screen.width / 2 + (index % columns - (cardsInRow - 1) / 2) * (CARD_WIDTH * scale + gap);
    const y = screen.height / 2 + (row - (rows - 1) / 2) * (CARD_HEIGHT * scale + gap);
    return new Matrix(scale, 0, 0, scale, x, y);
}

function travel(display: Container, from: Matrix, to: Matrix, progress: number) {
    const t = progress * progress * (3 - 2 * progress);
    display.position.set(from.tx + (to.tx - from.tx) * t, from.ty + (to.ty - from.ty) * t);
    const angle = Math.atan2(from.b, from.a);
    const turn = (Math.atan2(to.b, to.a) - angle + Math.PI * 3) % (Math.PI * 2) - Math.PI;
    display.rotation = angle + turn * t;
    const scale = Math.hypot(from.a, from.b);
    display.scale.set(scale + (Math.hypot(to.a, to.b) - scale) * t);
}

export class CardRevealAnimation {
    private readonly popover = new BoardCardPreview();
    private face?: Texture;
    private back?: Texture;
    private ownsFace = false;
    private ready = false;
    private finished = false;
    private display?: Container;
    private restoreView?: () => void;
    continuesToZone = false;

    constructor({ card, faceDownDescription }: CardRevealed, private readonly origin: () => RevealOrigin | undefined) {
        // A face-down object's public characteristics describe its back. Reveal its printed face.
        const state = faceDownDescription ? undefined : card.characteristics;
        const definition = state?.definition ?? card.card.def;
        const values = faceValues(definition, state);
        const front = loadCardFace(definition, frameLayers(definition, state, card.card.kind)).then(image => {
            if (!image || this.finished) return;
            if (sameFace(image.values, values)) {
                this.face = image.texture;
            } else {
                const canvas = createFaceCanvas();
                image.draw(canvas, values);
                this.face = Texture.from(canvas, true);
                this.ownsFace = true;
            }
        });
        const back = loadCardBack().then(texture => { this.back = texture; });
        void Promise.allSettled([front, back]).then(() => { this.ready = true; });
    }

    get transform() { return this.display?.getGlobalTransform(); }

    reveal(layer: Container, screen: { width: number; height: number }, index: number, count: number): BoardAnimation {
        const duration = REVEAL_TRAVEL_MS + holdMS;
        return { duration, reducedDuration: holdMS, ready: () => this.ready, start: reduced => {
            const origin = this.origin();
            if (!this.face || !origin) {
                this.finish();
                return;
            }
            const back = origin.view?.art.texture ?? this.back ?? this.face;
            if (origin.view) this.hideView(origin.view);
            const display = this.display = layer.addChild(new Container());
            const sprite = display.addChild(new Sprite(this.face));
            sprite.anchor.set(0.5);
            sprite.height = CARD_HEIGHT;
            return progress => {
                const motion = reduced ? 1 : Math.min(1, progress * duration / REVEAL_TRAVEL_MS);
                const target = displayTransform(screen, index, count);
                travel(display, origin.transform, target, motion);
                sprite.texture = motion < 0.5 && back !== Texture.EMPTY ? back : this.face;
                sprite.width = CARD_WIDTH * (back === this.face ? 1 : Math.max(0.02, Math.abs(1 - 2 * motion)));
                if (motion === 1) this.popover.show(sprite);
            };
        } };
    }

    returnToOrigin(onReturn: () => void): BoardAnimation {
        return { duration: REVEAL_TRAVEL_MS, start: () => {
            onReturn();
            if (this.continuesToZone || !this.display) return;
            const from = this.transform;
            const to = this.origin()?.transform;
            this.popover.hide();
            return progress => {
                if (progress === 1) this.finish();
                else if (to) travel(this.display, from, to, progress);
            };
        } };
    }

    follow(view: UICard, move: Draw): Draw {
        if (!this.display) return move;
        this.popover.hide();
        this.restoreView?.();
        this.hideView(view);
        return progress => {
            move(progress);
            if (progress === 1) this.finish();
            else this.display.setFromMatrix(view.getGlobalTransform());
        };
    }

    finish() {
        if (this.finished) return;
        this.finished = true;
        this.popover.hide();
        this.restoreView?.();
        this.restoreView = undefined;
        this.display?.destroy({ children: true });
        this.display = undefined;
        if (this.ownsFace) this.face.destroy(true);
        this.face = undefined;
        this.ownsFace = false;
    }

    private hideView(view: UICard) {
        view.clearPreview();
        const renderable = view.renderable;
        view.renderable = false;
        this.restoreView = () => { if (!view.destroyed) view.renderable = renderable; };
    }
}
