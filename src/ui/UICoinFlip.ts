import { CoinSide } from "@engine/events/GameEvent_CoinFlipped";
import type { CoinFlipped } from "@engine/events/GameRecord";
import type { BoardAnimation } from "./animationQueue";

export class UICoinFlip {
    private readonly panel = document.createElement("div");
    private readonly coin = document.createElement("div");
    private readonly source = document.createElement("div");
    private readonly result = document.createElement("strong");
    private readonly announcement = document.createElement("div");

    constructor() {
        this.panel.className = "coin-flip";
        this.panel.hidden = true;
        this.panel.setAttribute("aria-hidden", "true");
        this.coin.className = "coin-flip__coin";
        for (const side of [CoinSide.Heads, CoinSide.Tails]) {
            const face = document.createElement("span");
            face.className = "coin-flip__face";
            face.textContent = side[0];
            this.coin.append(face);
        }
        this.panel.append(this.coin, this.source, this.result);
        this.announcement.className = "visually-hidden";
        this.announcement.setAttribute("role", "status");
        document.body.append(this.panel, this.announcement);
    }

    animation({ player, sourceName, called, result }: CoinFlipped): BoardAnimation {
        const resultText = `${result} · ${player.name} ${called === result ? "wins" : "loses"} the flip`;
        const duration = 1200;
        const flight = 520 / duration;
        const landing = result === CoinSide.Heads ? 1080 : 1260;
        return { duration, reducedDuration: 900, start: reduced => {
            this.source.textContent = sourceName;
            this.result.textContent = "";
            this.announcement.textContent = "";
            this.panel.hidden = false;
            let revealed = false;
            return progress => {
                if (!revealed) {
                    const t = reduced ? 1 : Math.min(progress / flight, 1);
                    const height = 62 * Math.sin(Math.PI * t);
                    this.coin.style.transform = `translateY(${-height}px) rotateX(${landing * t}deg)`;
                    if (t === 1) {
                        this.result.textContent = resultText;
                        this.announcement.textContent = `${sourceName}. ${resultText}.`;
                        revealed = true;
                    }
                }
                if (progress === 1) this.panel.hidden = true;
            };
        } };
    }
}
