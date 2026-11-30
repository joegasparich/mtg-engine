import { Keyword } from "~/defs";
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

type RulesRun = TextRun & { struck?: boolean };
const keywords = new Set<string>(Object.values(Keyword));

function rulesWords(line: string, inactive: readonly Keyword[]): RulesRun[][] {
    // Oracle lists keyword abilities on their own lines, sometimes separated by commas or semicolons.
    const entries = line.split(/(?<=[,;])\s+/);
    const names = entries.map(entry => entry.replace(/[,;]$/, ""));
    if (names.every(name => keywords.has(name.toLowerCase()))) {
        return entries.map((entry, i) => {
            const name = names[i];
            const runs: RulesRun[] = [{ text: name, struck: inactive.some(keyword => keyword === name.toLowerCase()) }];
            if (entry.length > name.length) runs.push({ text: entry.slice(name.length) });
            return runs;
        });
    }
    return line.split(/\s+/).map(cardTextRuns);
}

// Measure whole words, including consecutive mana symbols and adjoining punctuation.
export function drawRulesText(ctx: CanvasRenderingContext2D, text: string, box: Box, inactiveKeywords: readonly Keyword[] = []) {
    if (!text) return;
    const paragraphs = text.split("\n").map(line => rulesWords(line.trim(), inactiveKeywords));
    for (let size = 31; size >= 1; size--) {
        ctx.font = cardFont(CardFont.MPlantin, size);
        const lineHeight = size * 1.12;
        const gap = size * 0.18;
        const space = ctx.measureText(" ").width;
        const positioned: { run: RulesRun; x: number; y: number; width: number }[] = [];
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
                    positioned.push({ run, x, y, width: widths[i] });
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
        for (const { run, x, y, width } of positioned) {
            if (run.symbol) drawCardSymbol(ctx, run.symbol, box.x + x, top + y, size);
            else ctx.fillText(run.text, box.x + x, top + y + size * 0.83);
            if (run.struck) ctx.fillRect(box.x + x, top + y + size * 0.55, width, Math.max(1, size * 0.065));
        }
        return;
    }
}
