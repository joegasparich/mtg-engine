import { boardEvents } from "./boardSource";
import { CanvasSource,Sprite,Texture } from "pixi.js";
import { GameEventType } from "@engine/events/GameEventManager";
import { viewingPlayer } from "./playerInput";
import { ManaUtility } from "@engine/mana";
import type Player from "@engine/Player";
import { cardTextRuns,drawCardSymbol,symbolNames } from "./cardSymbols";

const iconSize = 17;
const gap = 3;
const height = iconSize + 8;
const font = "600 17px system-ui, sans-serif";

export function createManaPoolDisplay(player: Player, seatAngle: number) {
    const source = new CanvasSource({ width: 1, height, resolution: window.devicePixelRatio || 1 });
    const display = new Sprite(new Texture({ source, dynamic: true }));
    display.angle = -seatAngle;
    display.anchor.set(0.5, seatAngle === 0 ? 1 : 0);
    display.y = -232;
    display.eventMode = "none";
    const status = document.createElement("div");
    status.className = "visually-hidden";
    status.setAttribute("role", "status");
    status.setAttribute("aria-label", player === viewingPlayer() ? "Your mana pool" : `${player.name}’s mana pool`);
    document.body.append(status);

    let previous: string;
    const refresh = () => {
        const text = ManaUtility.formatAmount(player.manaPool, { repeatLimit: 2 });
        if (text === previous) return;
        previous = text;
        const runs = cardTextRuns(text);
        status.textContent = runs.map(run => symbolNames[run.symbol] ?? run.text).join(" ");
        display.visible = runs.length > 0;
        if (!display.visible) return;

        const ctx = source.context2D;
        ctx.font = font;
        const widths = runs.map(run => run.symbol ? iconSize : ctx.measureText(run.text).width);
        const width = Math.ceil(16 + widths.reduce((sum, w) => sum + w, 0) + gap * (runs.length - 1));
        source.resize(width, height);
        ctx.setTransform(source.resolution, 0, 0, source.resolution, 0, 0);
        ctx.clearRect(0, 0, width, height);
        ctx.fillStyle = "#081b24ed";
        ctx.beginPath();
        ctx.roundRect(0, 0, width, height, 12);
        ctx.fill();
        ctx.font = font;
        ctx.fillStyle = "#e6eee9";
        ctx.textBaseline = "middle";
        let x = 8;
        runs.forEach((run, index) => {
            if (run.symbol) drawCardSymbol(ctx, run.symbol, x, 4, iconSize);
            else ctx.fillText(run.text, x, height / 2);
            x += widths[index] + gap;
        });
        source.update();
    };
    refresh();
    const unsubscribe = boardEvents().onGamePerformed(GameEventType.All, refresh);
    display.once("destroyed", () => {
        unsubscribe();
        status.remove();
    });
    return display;
}
