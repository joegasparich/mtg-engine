import { Container,Graphics,Text,type Sprite } from "pixi.js";
import { CARD_WIDTH } from "./cardDimensions";

export function cardScoreLabel(threat?: number | null, salt?: number | null) {
    const parts: string[] = [];
    if (threat !== undefined) parts.push(`Threat ${threat ?? "—"}`);
    const saltText = salt?.toFixed(2);
    if (saltText && saltText !== "0.00") parts.push(`Salt ${saltText}`);
    return parts.join(" · ");
}

export class CardScoreBadge extends Container {
    private readonly background = new Graphics();
    private readonly caption = new Text({ resolution: 3, style: {
        fontFamily: "system-ui, sans-serif", fontSize: 10, fontWeight: "700", fill: 0xf6e3b7,
    } });

    constructor() {
        super({ label: "card-scores", eventMode: "none" });
        this.caption.anchor.set(0.5);
        this.addChild(this.background, this.caption);
    }

    place(text: string, art: Sprite, attached: boolean) {
        if (this.caption.text !== text) {
            this.caption.text = text;
            const width = Math.ceil(this.caption.width) + 10;
            this.background.clear().roundRect(-width / 2, -6.5, width, 13, 3).fill(0x081b24);
        }

        const scale = art.width / CARD_WIDTH;
        const { a, b } = art.getGlobalTransform();
        this.rotation = -Math.atan2(b, a);
        this.scale.set(scale);
        if (!attached && Math.abs(b) > Math.abs(a)) {
            this.position.set(-Math.sign(b) * art.width * 0.32, 0);
        } else {
            // Attached Auras only expose their top strip while their host is in front.
            this.position.set(0, -art.height / 2 + (attached ? 21 : 33) * scale);
        }
    }
}
