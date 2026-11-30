import { Texture } from "pixi.js";
import type { Characteristics } from "@engine/effects/Layers";
import { loadImageFromExternalUrl } from "@utility/imageUtility";
import { BasicLandType,type CardColour,type CardDef,CardType,cardColours,definitionColours } from "~/defs";
import { isBasicLandType } from "~/rulesWords";
import { type Box,displayRulesText,drawRulesText } from "./cardRulesText";
import { cardTextRuns,drawCardSymbol,SymbolPlacement } from "./cardSymbols";
import { CardFont,cardFont,loadCardFonts } from "./cardFonts";

const WIDTH = 672;
const HEIGHT = 936;
// Coordinates of the art opening and printed fields on Card Conjurer's regular M15 frame.
const artWindow = { x: 53, y: 104, width: 566, height: 417 };
const nameBar = { x: 57, y: 47, width: 558, height: 46 };
const typeBar = { x: 57, y: 531, width: 558, height: 43 };
const rulesBox = { x: 62, y: 600, width: 548, height: 246 };
const statsPlate = { x: 507, y: 831, width: 126, height: 69 };
const normal = "#211b17";
const green = "#155c32";
const red = "#962326";

const landColours: Record<BasicLandType, CardColour> = {
    [BasicLandType.Plains]: "W", [BasicLandType.Island]: "U", [BasicLandType.Swamp]: "B",
    [BasicLandType.Mountain]: "R", [BasicLandType.Forest]: "G",
};

export function frameLayers(def: Readonly<CardDef>, currentColours?: ReadonlySet<CardColour>, subtypes: readonly string[] = def.subtypes ?? []) {
    const colours = currentColours ? [...currentColours] : definitionColours(def);
    if (def.types.includes(CardType.Land) && colours.length <= 1) {
        const lands = subtypes.filter(isBasicLandType);
        if (!colours.length && lands.length === 2) {
            const [left, right] = lands.map(type => `l${landColours[type].toLowerCase()}`);
            return { frame: left, rightFrame: right, stats: "m15PTC" };
        }
        const colour = colours[0] ?? (lands.length === 1 ? landColours[lands[0]] : undefined);
        return { frame: colour ? `l${colour.toLowerCase()}` : "m15FrameL", stats: `m15PT${colour ?? "C"}` };
    }
    const style = colours.length > 1 ? "M" : colours[0] ?? "A";
    return { frame: `m15Frame${style}`, stats: `m15PT${style}` };
}

export function frameKey(layers: ReturnType<typeof frameLayers>) {
    return layers.rightFrame ? `${layers.frame}/${layers.rightFrame}` : layers.frame;
}

type FaceState = Pick<Characteristics, "definition" | "abilities" | "name" | "rulesText" | "types" | "subtypes" | "power" | "toughness" | "basePower" | "baseToughness">;

export function faceValues(def: Readonly<CardDef>, state?: Readonly<FaceState>, damage = 0) {
    const types = state?.types ?? def.types;
    const subtypes = state?.subtypes ?? def.subtypes ?? [];
    const basic = def.types.includes(CardType.Land) && isBasicLandType(def.name);
    let rulesText = displayRulesText(state?.rulesText ?? def.oracle_text);
    let manaSymbol: CardColour | undefined;
    // CR 305.6: The reminder on a land with only intrinsic mana abilities follows its current land types.
    if (types.includes(CardType.Land) && /^\{T\}: Add \{[WUBRG]\}(?: or \{[WUBRG]\})?\.$/.test(rulesText)
        && def.oracle_text.startsWith("({T}: Add ")) {
        const mana = subtypes.filter(isBasicLandType).map(type => landColours[type]);
        rulesText = mana.length ? `{T}: Add ${mana.map(colour => `{${colour}}`).join(" or ")}.` : "";
        if (basic && mana.length === 1) manaSymbol = mana[0];
    }
    const creature = types.includes(CardType.Creature);
    const power = state?.power ?? def.power ?? 0;
    const toughness = (state?.toughness ?? def.toughness ?? 0) - damage;
    const printedStats = state ? undefined : def.powerToughnessText?.split("/");
    // CR 612.3. Losing a printed keyword changes its presentation on the live face.
    const inactiveKeywords = state?.definition.abilities?.flatMap(({ keyword }) =>
        keyword && !state.abilities.some(ability => ability.def.keyword === keyword) ? [keyword] : []) ?? [];
    const ink = (value: number, base: number) => value > base ? green : value < base ? red : normal;
    return {
        name: state?.name ?? def.name, types, subtypes, basic, rulesText, manaSymbol, inactiveKeywords,
        power: creature ? printedStats?.[0] ?? String(power) : "",
        toughness: creature ? printedStats?.[1] ?? String(toughness) : "",
        powerInk: ink(power, state?.basePower ?? def.power),
        toughnessInk: damage ? red : ink(toughness, state?.baseToughness ?? def.toughness),
    };
}

type FaceValues = ReturnType<typeof faceValues>;

function sameWords(a: readonly string[], b: readonly string[]) {
    return a === b || (a.length === b.length && a.every((word, i) => word === b[i]));
}

export function sameFace(a: FaceValues | undefined, b: FaceValues) {
    return a && a.name === b.name && a.rulesText === b.rulesText && a.basic === b.basic && a.manaSymbol === b.manaSymbol
        && a.power === b.power && a.toughness === b.toughness
        && a.powerInk === b.powerInk && a.toughnessInk === b.toughnessInk
        && sameWords(a.types, b.types) && sameWords(a.subtypes, b.subtypes) && sameWords(a.inactiveKeywords, b.inactiveKeywords);
}

function drawLine(ctx: CanvasRenderingContext2D, box: Box, parts: { text: string; ink: string }[], centered = false) {
    const widths = parts.map(part => ctx.measureText(part.text).width);
    const width = widths.reduce((a, b) => a + b, 0);
    ctx.save();
    ctx.translate(box.x + (centered ? box.width / 2 : 0), box.y + box.height / 2);
    ctx.scale(Math.min(1, box.width / (width || 1)), 1);
    ctx.textBaseline = "middle";
    let x = centered ? -width / 2 : 0;
    parts.forEach((part, i) => {
        ctx.fillStyle = part.ink;
        ctx.fillText(part.text, x, 1);
        x += widths[i];
    });
    ctx.restore();
}

export function createFaceCanvas() {
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    return canvas;
}

export class CardFace {
    readonly values: FaceValues;
    readonly canvas = createFaceCanvas();
    readonly texture: Texture;

    constructor(private readonly def: Readonly<CardDef>, private readonly art: Texture,
        private readonly frame: CanvasImageSource, private readonly stats: Texture, private readonly landSymbols?: Texture) {
        this.values = faceValues(def);
        this.paint(this.canvas, this.values);
        this.texture = Texture.from(this.canvas, true);
        this.texture.source.autoGenerateMipmaps = true;
    }

    draw(canvas: HTMLCanvasElement, values: FaceValues) {
        if (sameFace(this.values, values)) {
            const ctx = canvas.getContext("2d");
            ctx.clearRect(0, 0, WIDTH, HEIGHT);
            ctx.drawImage(this.canvas, 0, 0);
        } else {
            this.paint(canvas, values);
        }
    }

    private paint(canvas: HTMLCanvasElement, values: FaceValues) {
        const ctx = canvas.getContext("2d");
        ctx.clearRect(0, 0, WIDTH, HEIGHT);
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(0, 0, WIDTH, HEIGHT, 32);
        ctx.clip();

        const scale = Math.max(artWindow.width / this.art.width, artWindow.height / this.art.height);
        const sw = artWindow.width / scale;
        const sh = artWindow.height / scale;
        ctx.drawImage(this.art.source.resource, (this.art.width - sw) / 2, (this.art.height - sh) / 2, sw, sh,
            artWindow.x, artWindow.y, artWindow.width, artWindow.height);
        ctx.drawImage(this.frame, 0, 0, WIDTH, HEIGHT);

        const cost = cardTextRuns(this.def.cost ?? "");
        const pipSize = 32;
        const pipSpacing = 34;
        const costX = nameBar.x + nameBar.width - cost.length * pipSpacing;
        ctx.font = cardFont(CardFont.Beleren, 36);
        drawLine(ctx, { ...nameBar, width: costX - nameBar.x - 5 }, [{ text: values.name, ink: normal }]);
        cost.forEach((pip, i) => {
            if (pip.symbol) drawCardSymbol(ctx, pip.symbol, costX + i * pipSpacing, 53, pipSize, SymbolPlacement.ManaCost);
            else drawLine(ctx, { x: costX + i * pipSpacing, y: nameBar.y, width: pipSize, height: nameBar.height },
                [{ text: pip.text, ink: normal }]);
        });

        const changed = "#1749bf";
        const typeParts: { text: string; ink: string }[] = [];
        if (values.basic)
            typeParts.push({ text: "Basic ", ink: normal });
        values.types.forEach((word, i) => typeParts.push({
            text: (i ? " " : "") + word, ink: this.def.types.includes(word) ? normal : changed,
        }));
        values.subtypes.forEach((word, i) => typeParts.push({
            text: (i ? " " : " — ") + word, ink: this.def.subtypes?.includes(word) ? normal : changed,
        }));
        ctx.font = cardFont(CardFont.Beleren, 30);
        drawLine(ctx, typeBar, typeParts);

        if (values.manaSymbol && this.landSymbols) {
            // The five M15 basic land symbols share one image in WUBRG order.
            const w = this.landSymbols.width / cardColours.length;
            const h = this.landSymbols.height;
            ctx.drawImage(this.landSymbols.source.resource, cardColours.indexOf(values.manaSymbol) * w, 0, w, h,
                (WIDTH - w) / 2, rulesBox.y + (rulesBox.height - h) / 2, w, h);
        } else {
            drawRulesText(ctx, values.rulesText, { ...rulesBox, height: rulesBox.height - (values.power ? 20 : 0) }, values.inactiveKeywords);
        }

        if (values.power) {
            ctx.drawImage(this.stats.source.resource, statsPlate.x, statsPlate.y, statsPlate.width, statsPlate.height);
            ctx.font = cardFont(CardFont.BelerenSmallCaps, 35);
            drawLine(ctx, { x: 528, y: 840, width: 96, height: 43 }, [
                { text: values.power, ink: values.powerInk }, { text: "/", ink: normal },
                { text: values.toughness, ink: values.toughnessInk },
            ], true);
        }

        ctx.font = cardFont(CardFont.BelerenSmallCaps, 19);
        drawLine(ctx, { x: 49, y: 882, width: 450, height: 28 }, [{ text: this.def.artist, ink: "#fff" }]);
        ctx.restore();
    }
}

const faces = new WeakMap<Readonly<CardDef>, Map<string, Promise<CardFace | undefined>>>();

function blendLandFrames(left: Texture, right: Texture) {
    const canvas = createFaceCanvas();
    const ctx = canvas.getContext("2d");
    const fade = ctx.createLinearGradient(WIDTH * 0.40, 0, WIDTH * 0.60, 0);
    fade.addColorStop(0, "transparent");
    fade.addColorStop(1, "#000");
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.globalCompositeOperation = "source-in";
    ctx.drawImage(right.source.resource, 0, 0, WIDTH, HEIGHT);
    ctx.globalCompositeOperation = "destination-over";
    ctx.drawImage(left.source.resource, 0, 0, WIDTH, HEIGHT);
    return canvas;
}

export function loadCardFace(def: Readonly<CardDef>, layers = frameLayers(def)) {
    const { frame, rightFrame, stats } = layers;
    const key = frameKey(layers);
    let variants = faces.get(def);
    if (!variants) {
        variants = new Map();
        faces.set(def, variants);
    }
    let pending = variants.get(key);
    if (!pending) {
        const base = `${import.meta.env.BASE_URL}frames/m15/`;
        const basic = def.types.includes(CardType.Land) && isBasicLandType(def.name);
        pending = Promise.all([
            loadImageFromExternalUrl(def.image_url),
            loadImageFromExternalUrl(base + frame + ".webp"),
            loadImageFromExternalUrl(base + stats + ".webp"),
            basic ? loadImageFromExternalUrl(base + "basic-mana.webp") : undefined,
            rightFrame ? loadImageFromExternalUrl(base + rightFrame + ".webp") : undefined,
            loadCardFonts(),
        ]).then(([art, left, plate, landSymbols, right]) => {
            if (art && left && plate && (!rightFrame || right)) {
                const background = right ? blendLandFrames(left, right) : left.source.resource;
                return new CardFace(def, art, background, plate, landSymbols);
            }
            variants.delete(key);
        });
        variants.set(key, pending);
    }
    return pending;
}
