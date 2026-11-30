import { cardTextRuns,drawCardSymbol,type TextRun } from "./cardSymbols";
import { CardFont,cardFont } from "./cardFonts";

export interface Box {
    x: number;
    y: number;
    width: number;
    height: number;
}

const reminderFreeText = new Map<string, string>();

// CR 207.2a. Parenthetical reminders are omitted on the rendered face. Keep a
// basic land's intrinsic mana ability (CR 305.6) available for its symbol and accessible label.
export function displayRulesText(text: string) {
    if (!text.includes("(")) return text;
    const cached = reminderFreeText.get(text);
    if (cached !== undefined) return cached;
    const result = text.replace(/\((\{T\}: Add [^()]+)\)/g, "$1")
        .replace(/[ \t]*\([^()]*\)/g, "").split("\n").map(line => line.trim()).filter(Boolean).join("\n");
    reminderFreeText.set(text, result);
    return result;
}

// Measure whole words, including consecutive mana symbols and adjoining punctuation.
export function drawRulesText(ctx: CanvasRenderingContext2D, text: string, box: Box) {
    if (!text) return;
    const paragraphs = text.split("\n").map(line => line.trim().split(/\s+/).map(cardTextRuns));
    for (let size = 31; size >= 1; size--) {
        ctx.font = cardFont(CardFont.MPlantin, size);
        const lineHeight = size * 1.12;
        const gap = size * 0.18;
        const space = ctx.measureText(" ").width;
        const positioned: { run: TextRun; x: number; y: number }[] = [];
        let y = 0;
        let maxWidth = 0;
        for (const words of paragraphs) {
            let x = 0;
            for (const word of words) {
                const widths = word.map(run => run.symbol ? size : ctx.measureText(run.text).width);
                const width = widths.reduce((a, b) => a + b, 0);
                if (x && x + space + width > box.width) {
                    x = 0;
                    y += lineHeight;
                }
                if (x) x += space;
                word.forEach((run, i) => {
                    positioned.push({ run, x, y });
                    x += widths[i];
                });
                maxWidth = Math.max(maxWidth, x);
            }
            y += lineHeight + gap;
        }
        const height = y - gap;
        if (maxWidth > box.width || height > box.height) continue;

        const top = box.y + (box.height - height) / 2;
        ctx.fillStyle = "#211c18";
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
        for (const { run, x, y } of positioned) {
            if (run.symbol) drawCardSymbol(ctx, run.symbol, box.x + x, top + y, size);
            else ctx.fillText(run.text, box.x + x, top + y + size * 0.83);
        }
        return;
    }
}
