import { Container,Graphics,Sprite,Text,Texture,type Ticker } from "pixi.js";
import type { CardObject } from "@engine/GameObject";
import UICard,{ CARD_HEIGHT,CARD_WIDTH } from "@ui/UICard";
import { BattlefieldCardGroup } from "@ui/UIBattlefield";
import type UIRoot from "@ui/UIRoot";
import { pixi } from "@ui/UIRoot";
import { loadImageFromExternalUrl } from "@utility/imageUtility";
import { flightPose,meterPosition,planThrow } from "./flight";
import { footprint,touchedCards } from "./landing";

// Standard Magic back, with transparent corners: https://backs.scryfall.io/normal/0/a/0aeebaf5-8c7d-4636-9e82-8c27447861f7.jpg
const cardBackUrl = `${import.meta.env.BASE_URL}chaos-orb/card-back.webp`;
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
    private back?: Texture;
    private flight?: ReturnType<typeof planThrow>;
    private elapsed = 0;
    private angle: number;
    private phase = ThrowPhase.Angle;
    private meterValue = 0.5;
    private readonly forward: number;
    private readonly orb: UICard;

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
        void loadImageFromExternalUrl(cardBackUrl).then(texture => { this.back = texture; });
        this.updateMeter();
        pixi.ticker.add(this.tick);
    }

    private get origin() { return this.orb.art.getGlobalPosition(); }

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
            this.flight = planThrow(start, this.angle, this.meterValue, pixi.screen);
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
        sprite.width = CARD_WIDTH * pose.scale;
        sprite.height = CARD_HEIGHT * pose.scale * Math.max(0.012, Math.abs(pose.flip));
        this.shadow.clear().roundRect(-CARD_WIDTH / 2, -CARD_HEIGHT / 2, CARD_WIDTH, CARD_HEIGHT, 6)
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
