import { cardData } from "~/index";
import { faceValues } from "@ui/cardFace";
import { Keyword } from "~/defs";
import { drawRulesText } from "@ui/cardRulesText";
import { cardTextRuns,drawCardSymbol,SymbolPlacement } from "@ui/cardSymbols";

test("every brace symbol in the catalogue is drawable, and unfamiliar notation stays readable", () => {
    const text = cardData.map(card => faceValues(card).rulesText).join("\n");
    for (const match of text.matchAll(/\{([^{}]+)\}/g))
        expect(cardTextRuns(match[0])).toEqual([{ text: match[0], symbol: match[1] }]);
    expect(cardTextRuns("({X}{12}, {Q}: {future}.)")).toEqual([
        { text: "(" }, { text: "{X}", symbol: "X" }, { text: "{12}", symbol: "12" },
        { text: ", " }, { text: "{Q}", symbol: "Q" }, { text: ": " }, { text: "{future}" }, { text: ".)" },
    ]);
});

test("adjacent symbols and their punctuation wrap together", () => {
    vi.stubGlobal("Path2D", class {});
    try {
        const drawn: { text: string; x: number; y: number; font: string }[] = [];
        const ctx = {
            font: "", save: vi.fn(), restore: vi.fn(), translate: vi.fn(), scale: vi.fn(),
            beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn(),
            measureText: (s: string) => ({ width: s.length * 10 }),
            fillText(text: string, x: number, y: number) { drawn.push({ text, x, y, font: this.font }); },
        };
        drawRulesText(ctx as unknown as CanvasRenderingContext2D, "Pay {U}{T}:\nDraw.", { x: 0, y: 0, width: 80, height: 200 });
        expect(drawn.map(run => run.text)).toEqual(["Pay", ":", "Draw."]);
        const [pay, colon, draw] = drawn;
        expect(draw.font).toContain("MPlantin");
        expect(ctx.translate).toHaveBeenCalledWith(0, expect.any(Number));
        expect(ctx.translate).toHaveBeenCalledWith(31, ctx.translate.mock.calls[0][1]);
        expect(colon.x).toBe(62);
        expect(colon.y).toBeGreaterThan(pay.y);
        expect(draw.y).toBeGreaterThan(colon.y);
    } finally {
        vi.unstubAllGlobals();
    }
});

test.each([",", ";"])("strikethrough covers only the inactive keyword in a %s-separated list", separator => {
    const ctx = {
        measureText: (s: string) => ({ width: s.length * 10 }),
        fillText: vi.fn(), fillRect: vi.fn(),
    };
    drawRulesText(ctx as unknown as CanvasRenderingContext2D, `First strike${separator} flying\nThis creature gains first strike.`,
        { x: 12, y: 0, width: 200, height: 250 }, [Keyword.FirstStrike]);
    expect(ctx.fillRect).toHaveBeenCalledTimes(1);
    const [x, y, width, height] = ctx.fillRect.mock.calls[0];
    const [, textX, baseline] = ctx.fillText.mock.calls.find(([text]) => text === "First strike");
    expect(x).toBe(textX);
    expect(width).toBe(ctx.measureText("First strike").width);
    expect(y + height).toBeLessThan(baseline);
});

test("only the mana-cost disk casts a shadow", () => {
    vi.stubGlobal("Path2D", class {});
    try {
        const fills: { colour: string; y: number }[] = [];
        const ctx = {
            shadowColor: "transparent", shadowOffsetY: 0,
            save() {}, restore() {}, translate() {}, scale() {}, beginPath() {}, arc() {},
            fill() { fills.push({ colour: this.shadowColor, y: this.shadowOffsetY }); },
        };
        drawCardSymbol(ctx as unknown as CanvasRenderingContext2D, "U", 0, 0, 32);
        drawCardSymbol(ctx as unknown as CanvasRenderingContext2D, "U", 0, 0, 32, SymbolPlacement.ManaCost);
        const [inlineDisk, inlineGlyph, costDisk, costGlyph] = fills;
        expect([inlineDisk, inlineGlyph, costGlyph].every(fill => fill.colour === "transparent")).toBe(true);
        expect(costDisk.colour).not.toBe("transparent");
        expect(costDisk.y).toBeGreaterThan(0);
    } finally {
        vi.unstubAllGlobals();
    }
});
