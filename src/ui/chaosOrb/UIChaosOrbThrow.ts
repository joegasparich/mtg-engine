import { onlineBoardSource } from "@ui/boardSource";
import { Container,Graphics,Sprite,Text,Texture,type Ticker } from "pixi.js";
import type { CardObject } from "@engine/GameObject";
import UICard from "@ui/UICard";
import { CARD_HEIGHT,CARD_WIDTH } from "@ui/cardDimensions";
import { BattlefieldCardGroup } from "@ui/UIBattlefield";
import type UIRoot from "@ui/UIRoot";
import { pixi } from "@ui/UIRoot";
import { loadCardBack } from "@ui/cardFace";
import { flightPose,meterPosition,planThrow } from "./flight";
import { throwFlight } from "~/online/throw";
import { footprint,touchedCards } from "./landing";

const flightMS = 1450;

const anglePassMS = 2200;
const powerPassMS = 950;

enum ThrowPhase { Angle, Power, Flight }

export class UIChaosOrbThrow {
    private readonly layer = new Container();
    private readonly guide = this.layer.addChild(new Graphics());
    private readonly meter = this.layer.addChild(new Container());
    private readonly track = this.meter.addChild(new Graphics());
    private readonly readout = this.meter.addChild(new Text({ style: { fontFamily: "Arial", fontSize: 14, fontWeight: "bold", fill: 0xffffff } }));
    private readonly shadow = this.layer.addChild(new Graphics());
    private readonly flying = this.layer.addChild(new Sprite());
    private readonly status = document.createElement("p");
    private readonly button = document.createElement("button");
    private readonly restore: (() => void)[] = [];
    private readonly field: UICard[] = [];
    private readonly networkBoard = onlineBoardSource?.throwLayout;
    private readonly networkMapping?: { scale: number; x: number; y: number };
    private back?: Texture;
    private flight?: ReturnType<typeof planThrow>;
    private elapsed = 0;
    private angle: number;
    private phase = ThrowPhase.Angle;
    private meterValue = 0.5;
    private readonly forward: number;
    private readonly orb: UICard;
    private networkOrb?: Sprite;

    constructor(root: UIRoot, source: CardObject, prompt: string, panel: HTMLElement,
        private readonly submit: (hits: CardObject[]) => void) {
        this.orb = root.getCardView(source);
        for (const player of root.players) {
            for (const group of player.battlefield.children) {
                if (!(group instanceof BattlefieldCardGroup)) continue;
                for (const view of group.children) {
                    this.restore.push(view.freezeForBoardChoice());
                    if (view !== this.orb) this.field.push(view);
                }
            }
        }
        this.field.reverse(); // Pixi draws later siblings on top, including Aura hosts.
        if (this.networkBoard) {
            const { width, height } = this.networkBoard.size;
            const scale = Math.min(pixi.screen.width / width, pixi.screen.height / height);
            this.networkMapping = { scale, x: (pixi.screen.width - width * scale) / 2,
                y: (pixi.screen.height - height * scale) / 2 };
            this.addNetworkField();
        }
        this.forward = this.origin.y > pixi.screen.height / 2 ? -Math.PI / 2 : Math.PI / 2;
        this.flying.anchor.set(0.5);
        this.flying.visible = false;
        this.layer.eventMode = "static";
        this.layer.interactiveChildren = false;
        this.layer.hitArea = pixi.screen;
        pixi.stage.addChild(this.layer);
        this.readout.anchor.set(0.5, 1);
        this.readout.position.set(0, -8);
        this.status.textContent = prompt;
        this.button.textContent = "Lock angle";
        this.button.addEventListener("click", () => this.lock());
        this.button.addEventListener("keydown", event => {
            if (event.repeat) event.preventDefault();
        });
        panel.append(this.status, this.button);
        void loadCardBack().then(texture => { this.back = texture; });
        this.updateMeter();
        pixi.ticker.add(this.tick);
    }

    private networkPoint(point: { x: number; y: number }) {
        const { scale, x, y } = this.networkMapping;
        return { x: x + point.x * scale, y: y + point.y * scale };
    }

    private get origin() {
        return this.networkBoard ? this.networkPoint(this.networkBoard.origin) : this.orb.art.getGlobalPosition();
    }

    private get cardWidth() { return this.networkBoard ? this.networkBoard.cardSize.width * this.networkMapping.scale : CARD_WIDTH; }
    private get cardHeight() { return this.networkBoard ? this.networkBoard.cardSize.height * this.networkMapping.scale : CARD_HEIGHT; }

    private addNetworkField() {
        // Show the server's collision geometry using these same card textures.
        const cards = new Map([...this.field, this.orb].map(view => [view.object.id, view]));
        let index = 0;
        for (const { id, center, rotation } of [...this.networkBoard.cards].reverse()) {
            const view = cards.get(id);
            if (!view) continue;
            const copy = new Sprite(view.art.texture);
            copy.anchor.set(.5);
            copy.position.copyFrom(this.networkPoint(center));
            copy.rotation = rotation;
            copy.width = this.cardWidth;
            copy.height = this.cardHeight;
            this.layer.addChildAt(copy, index++);
        }
        for (const view of [...this.field, this.orb]) {
            const rendered = view.renderable;
            view.renderable = false;
            this.restore.push(() => { view.renderable = rendered; });
        }
        const orb = new Sprite(this.orb.art.texture);
        orb.anchor.set(.5);
        orb.position.copyFrom(this.origin);
        orb.rotation = this.networkBoard.rotation;
        orb.width = this.cardWidth;
        orb.height = this.cardHeight;
        this.layer.addChildAt(orb, index);
        this.networkOrb = orb;
    }

    focus() { this.button.focus(); }

    private lock() {
        if (this.phase === ThrowPhase.Flight) return;
        this.elapsed = 0;
        if (this.phase === ThrowPhase.Angle) {
            this.phase = ThrowPhase.Power;
            this.button.textContent = "Lock power";
            this.status.textContent = "Lock the power to throw.";
            this.updateMeter();
            return;
        }

        this.phase = ThrowPhase.Flight;
        this.guide.clear();
        this.meter.visible = false;
        this.orb.visible = false;
        if (this.networkOrb) this.networkOrb.visible = false;
        this.flying.visible = true;
        this.button.disabled = true;
        this.status.textContent = "In flight";
        this.drawFlight(0);
    }

    private updateMeter() {
        const aiming = this.phase === ThrowPhase.Angle;
        const start = this.origin;
        if (aiming) {
            this.meterValue = meterPosition(this.elapsed + anglePassMS / 2, anglePassMS);
            this.angle = this.forward + (this.meterValue - 0.5) * Math.PI * 2;
        } else {
            this.meterValue = meterPosition(this.elapsed, powerPassMS);
            // Locking launches this exact preview, even if the viewport changes between frames.
            if (this.networkBoard) {
                const flight = throwFlight(this.networkBoard, { angle: this.angle, power: this.meterValue });
                this.flight = { ...flight, origin: this.networkPoint(flight.origin), landing: this.networkPoint(flight.landing),
                    lift: flight.lift * this.networkMapping.scale };
            } else this.flight = planThrow(start, this.angle, this.meterValue, pixi.screen);
        }
        const degrees = Math.round((this.angle - this.forward) * 180 / Math.PI);
        this.readout.text = aiming ? `Angle  ${degrees}°` : `Power  ${Math.round(this.meterValue * 100)}%`;
        const halfWidth = 73;
        const cursor = halfWidth * (2 * this.meterValue - 1);
        const x = Math.max(halfWidth + 12, Math.min(pixi.screen.width - halfWidth - 12, start.x));
        const y = start.y + CARD_HEIGHT / 2 + 48;
        this.meter.position.set(x, y < pixi.screen.height - 12 ? y : Math.max(40, start.y - CARD_HEIGHT / 2 - 16));
        this.track.clear().roundRect(-halfWidth - 8, -30, 2 * halfWidth + 16, 42, 8).fill({ color: 0x10232a, alpha: 0.96 })
            .rect(-halfWidth, -2, 2 * halfWidth, 5).fill(0x527078)
            .rect(-halfWidth, -2, cursor + halfWidth, 5).fill(aiming ? 0xffce77 : 0x73d7cb)
            .rect(cursor - 2, -5, 4, 11).fill(0xffffff);

        const tip = aiming
            ? { x: start.x + CARD_WIDTH * Math.cos(this.angle), y: start.y + CARD_WIDTH * Math.sin(this.angle) }
            : this.flight.landing;
        const head = Math.min(16, Math.hypot(tip.x - start.x, tip.y - start.y) / 2);
        this.guide.clear().moveTo(start.x, start.y).lineTo(tip.x, tip.y);
        for (const side of [-0.5, 0.5])
            this.guide.moveTo(tip.x, tip.y).lineTo(tip.x - head * Math.cos(this.angle + side), tip.y - head * Math.sin(this.angle + side));
        this.guide.stroke({ width: 3, color: 0xffce77 });
    }

    private get startingRotation() {
        if (this.networkBoard) return this.networkBoard.rotation;
        const matrix = this.orb.getGlobalTransform();
        return Math.atan2(matrix.b, matrix.a);
    }

    private drawFlight(t: number) {
        const pose = flightPose(this.flight, t);
        const sprite = this.flying;
        sprite.position.set(pose.x, pose.y);
        sprite.rotation = this.startingRotation + pose.rotation;
        sprite.texture = pose.flip >= 0 ? this.orb.art.texture : this.back ?? Texture.WHITE;
        sprite.tint = pose.flip < 0 && !this.back ? 0x63391d : 0xffffff;
        sprite.width = this.cardWidth * pose.scale;
        sprite.height = this.cardHeight * pose.scale * Math.max(0.012, Math.abs(pose.flip));
        this.shadow.clear().roundRect(-this.cardWidth / 2, -this.cardHeight / 2, this.cardWidth, this.cardHeight, 6)
            .fill({ color: 0x000000, alpha: 0.4 - 0.23 * pose.elevation });
        this.shadow.rotation = sprite.rotation;
        this.shadow.position.set(pose.x + pose.elevation * 8, pose.groundY + pose.elevation * 6);
    }

    private tick = (ticker: Ticker) => {
        this.elapsed += ticker.deltaMS;
        if (this.phase !== ThrowPhase.Flight) {
            this.updateMeter();
            return;
        }
        this.drawFlight(Math.min(1, this.elapsed / flightMS));
        if (this.elapsed < flightMS + 350) return;
        pixi.ticker.remove(this.tick);
        if (this.networkBoard && onlineBoardSource?.submitThrow) {
            void onlineBoardSource.submitThrow({ angle: this.angle, power: this.meterValue }).then(accepted => {
                if (accepted || this.layer.destroyed) return;
                this.phase = ThrowPhase.Angle;
                this.elapsed = 0;
                this.meter.visible = true;
                this.orb.visible = true;
                if (this.networkOrb) this.networkOrb.visible = true;
                this.flying.visible = false;
                this.shadow.clear();
                this.button.disabled = false;
                this.button.textContent = "Lock angle";
                pixi.ticker.add(this.tick);
            });
            return;
        }
        const orb = footprint(this.flight.landing, CARD_WIDTH, CARD_HEIGHT, this.flying.rotation);
        const cards = this.field.map(view => {
            const matrix = view.getGlobalTransform();
            return { card: view.object, corners: footprint(view.art.getGlobalPosition(), CARD_WIDTH, CARD_HEIGHT, Math.atan2(matrix.b, matrix.a)) };
        });
        this.submit(touchedCards(orb, cards));
    };

    close() {
        pixi.ticker.remove(this.tick);
        this.orb.visible = true;
        for (const restore of this.restore) restore();
        this.layer.destroy({ children: true });
    }
}
