// Glyph outlines from Andrew Gioia's Mana (SIL OFL 1.1). Magic symbols © Wizards of the Coast.
import outlines from "./manaGlyphs.json";
import { CardFont,cardFont } from "./cardFonts";

const backgrounds: Record<string, string> = {
    W: "#f8f1cf", U: "#a9d8eb", B: "#b5aaa3", R: "#eba68c", G: "#9bc4a8", Q: "#302e2c",
};
export const symbolNames: Record<string, string> = { W: "White mana", U: "Blue mana", B: "Black mana", R: "Red mana",
    G: "Green mana", C: "Colorless mana", T: "Tap", Q: "Untap" };
const paths = new Map<string, Path2D>();

export type TextRun = { text: string; symbol?: string };

export enum SymbolPlacement { Inline, ManaCost }

export function cardTextRuns(text: string): TextRun[] {
    return text.split(/(\{[^{}\s]+\})/).filter(Boolean).map(part => {
        const symbol = part.slice(1, -1);
        return part.startsWith("{") && part.endsWith("}") && (Object.hasOwn(outlines, symbol) || /^(\d+|[XYZ])$/.test(symbol))
            ? { text: part, symbol } : { text: part };
    });
}

export function drawCardSymbol(ctx: CanvasRenderingContext2D, symbol: string, x: number, y: number, size: number,
    placement = SymbolPlacement.Inline) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size / 32, size / 32);
    ctx.fillStyle = backgrounds[symbol] ?? "#ccc6bb";
    ctx.beginPath();
    ctx.arc(16, 16, 15, 0, 2 * Math.PI);
    if (placement === SymbolPlacement.ManaCost) {
        // Regular M15 pips cast a crisp shadow slightly left and below the disk.
        ctx.shadowColor = "#171514";
        ctx.shadowOffsetX = -size * 0.02;
        ctx.shadowOffsetY = size * 0.085;
    }
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.fillStyle = symbol === "Q" ? "white" : "#171514";
    if (Object.hasOwn(outlines, symbol)) {
        if (!paths.has(symbol))
            paths.set(symbol, new Path2D(outlines[symbol as keyof typeof outlines]));
        ctx.translate(3, 3);
        ctx.scale(26 / 32, 26 / 32);
        ctx.fill(paths.get(symbol));
    } else {
        ctx.font = cardFont(CardFont.MPlantin, 25);
        ctx.textBaseline = "middle";
        ctx.textAlign = "center";
        ctx.fillText(symbol, 16, 17, 26);
    }
    ctx.restore();
}

export function setCardText(element: HTMLElement, text: string) {
    element.replaceChildren(...cardTextRuns(text).map(run => {
        if (!run.symbol) return run.text;
        const icon = document.createElement("canvas");
        icon.className = "card-symbol";
        icon.width = icon.height = 48;
        icon.textContent = run.text;
        icon.setAttribute("role", "img");
        icon.setAttribute("aria-label", symbolNames[run.symbol] ?? run.symbol);
        drawCardSymbol(icon.getContext("2d"), run.symbol, 0, 0, 48);
        return icon;
    }));
}
