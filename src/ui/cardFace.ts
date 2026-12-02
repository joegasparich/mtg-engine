import { CardKind } from "@engine/Card";
import { Texture } from "pixi.js";
import { faceDownCreature,type Characteristics } from "@engine/effects/Layers";
import { basicLandColours,getBasicLandMana } from "@engine/abilities/BasicLandMana";
import { loadImageFromExternalUrl } from "@utility/imageUtility";
import { type CardColour,type CardDef,CardSupertype,CardType,cardColours,definitionColours,type Keyword } from "~/defs";
import { abilityRulesText,isBasicLandType,spellModeText } from "~/rulesWords";
import { type Box,displayRulesText,drawRulesText } from "./cardRulesText";
import { cardTextRuns,drawCardSymbol,SymbolPlacement } from "./cardSymbols";
import { CardFont,cardFont,loadCardFonts } from "./cardFonts";

// Standard Magic back with transparent corners, from Scryfall.
export const cardBackUrl = `${import.meta.env.BASE_URL}chaos-orb/card-back.webp`;
export function loadCardBack() {
    return loadImageFromExternalUrl(cardBackUrl);
}

const WIDTH = 672;
const HEIGHT = 936;
// Printed field bounds from Card Conjurer's regular M15 and M15 token packs at 672 × 936.
const regularLayout = {
    artWindow: { x: 53, y: 104, width: 566, height: 417 },
    nameBar: { x: 57, y: 47, width: 558, height: 46 },
    typeBar: { x: 57, y: 531, width: 558, height: 43 },
    setSymbolCenterY: 0.5910 * HEIGHT,
    rulesBox: { x: 62, y: 600, width: 548, height: 246 },
};
const tokenLayout = {
    artWindow: { x: 51, y: 116, width: 571, height: 483 },
    nameBar: { x: 57, y: 49, width: 558, height: 51 },
    typeBar: { x: 57, y: 608, width: 558, height: 51 },
    setSymbolCenterY: 0.6743 * HEIGHT,
    rulesBox: { x: 58, y: 669, width: 556, height: 192 },
};
const statsPlate = { x: 507, y: 831, width: 126, height: 69 };
const normal = "#211b17";
const green = "#155c32";
const red = "#962326";

type FrameState = { colours: ReadonlySet<CardColour>; subtypes?: readonly string[] };

export function frameLayers(def: Readonly<CardDef>, state?: FrameState, kind = CardKind.Card) {
    const colours = state ? [...state.colours] : definitionColours(def);
    const style = colours.length > 1 ? "M" : colours[0] ?? "A";
    if (kind === CardKind.Token && def !== faceDownCreature) {
        const land = !colours.length && def.types.includes(CardType.Land);
        return { token: true, frame: land ? "l" : style.toLowerCase(), stats: `m15PT${land ? "C" : style}` };
    }
    const legendary = def.supertypes?.includes(CardSupertype.Legendary);
    if (def.types.includes(CardType.Land) && colours.length <= 1) {
        const lands = (state?.subtypes ?? def.subtypes ?? []).filter(isBasicLandType);
        if (!colours.length && lands.length === 2) {
            const [left, right] = lands.map(type => `l${basicLandColours[type].toLowerCase()}`);
            return { frame: left, rightFrame: right, stats: "m15PTC", crown: legendary ? "m15CrownL" : undefined };
        }
        const colour = colours[0] ?? (lands.length === 1 ? basicLandColours[lands[0]] : undefined);
        return { frame: colour ? `l${colour.toLowerCase()}` : "m15FrameL", stats: `m15PT${colour ?? "C"}`,
            ...(legendary ? { crown: `m15Crown${colour ?? "L"}` } : {}) };
    }
    return { frame: `m15Frame${style}`, stats: `m15PT${style}`, ...(legendary ? { crown: `m15Crown${style}` } : {}) };
}

export function frameKey(layers: ReturnType<typeof frameLayers>) {
    if (layers.token) return `token-m15/${layers.frame}`;
    return [layers.frame, layers.rightFrame, layers.crown].filter(Boolean).join("/");
}

type FaceState = Pick<Characteristics, "definition" | "abilities" | "name" | "wordReplacements" | "types" | "supertypes" | "subtypes" | "power" | "toughness" | "basePower" | "baseToughness">;

function faceRules(def: Readonly<CardDef>, state?: Readonly<FaceState>) {
    const printed = def.abilities ?? [];
    const modes = def.spellModes ?? [];
    const words = state?.wordReplacements;
    const landTypes = (state?.types ?? def.types).includes(CardType.Land)
        ? (state?.subtypes ?? def.subtypes ?? []).filter(isBasicLandType) : [];
    const intrinsic = new Map(landTypes.map(type => [getBasicLandMana(type), basicLandColours[type]]));
    // CR 700.2. A spell on the stack still shows every mode. Its bound chosen mode is already in that list.
    const entries = state ? state.abilities.filter(ability => !modes.some(mode => mode.abilities.includes(ability.originalDefinition)))
        .map(ability => ({ def: ability.originalDefinition, text: ability.getRulesText(words) }))
        : [...printed, ...intrinsic.keys()].map(def => ({ def, text: abilityRulesText(def) }));
    const inactiveKeywords: Keyword[] = [];
    if (state) {
        // Retain a lost printed keyword at its printed position for the strike-through.
        for (const [index, def] of printed.entries()) {
            if (!def.keyword || entries.some(entry => entry.def.keyword === def.keyword)) continue;
            const next = entries.findIndex(entry => !printed.includes(entry.def) || printed.indexOf(entry.def) > index);
            entries.splice(next < 0 ? entries.length : next, 0, { def, text: abilityRulesText(def) });
            inactiveKeywords.push(def.keyword);
        }
    }
    const lines: string[] = [];
    if (modes.length) lines.push("Choose one —", ...modes.map(mode => "• " + spellModeText(mode, words)));
    const mana = entries.filter(entry => intrinsic.has(entry.def)).map(entry => intrinsic.get(entry.def));
    let drewMana = false;
    for (const entry of entries) {
        // CR 305.6. Combine the intrinsic mana abilities that the land currently has into one line.
        if (intrinsic.has(entry.def)) {
            if (drewMana) continue;
            drewMana = true;
            if (mana.length > 1) {
                lines.push(`{T}: Add ${mana.map(colour => `{${colour}}`).join(" or ")}.`);
                continue;
            }
        }
        if (entry.text) lines.push(entry.text);
    }
    const rulesText = displayRulesText(lines.join("\n"));
    const manaSymbol = mana.length === 1 && lines.length === 1 && def.supertypes?.includes(CardSupertype.Basic) ? mana[0] : undefined;
    return { rulesText, manaSymbol, inactiveKeywords };
}

export function faceValues(def: Readonly<CardDef>, state?: Readonly<FaceState>, damage = 0) {
    const types = state?.types ?? def.types;
    const supertypes = state?.supertypes ?? def.supertypes ?? [];
    const subtypes = state?.subtypes ?? def.subtypes ?? [];
    const creature = types.includes(CardType.Creature);
    const power = state?.power ?? def.power ?? 0;
    const toughness = (state?.toughness ?? def.toughness ?? 0) - damage;
    const printedStats = state ? undefined : def.powerToughnessText?.split("/");
    const ink = (value: number, base: number) => value > base ? green : value < base ? red : normal;
    return {
        name: state?.name ?? def.name, types, supertypes, subtypes, ...faceRules(state?.definition ?? def, state),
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
    return a && a.name === b.name && a.rulesText === b.rulesText && a.manaSymbol === b.manaSymbol
        && a.power === b.power && a.toughness === b.toughness
        && a.powerInk === b.powerInk && a.toughnessInk === b.toughnessInk
        && sameWords(a.types, b.types) && sameWords(a.supertypes, b.supertypes)
        && sameWords(a.subtypes, b.subtypes) && sameWords(a.inactiveKeywords, b.inactiveKeywords);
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

export function createFaceCanvas(width = WIDTH) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = Math.round(width * HEIGHT / WIDTH);
    return canvas;
}

export class CardFace {
    readonly values: FaceValues;
    readonly canvas: HTMLCanvasElement;
    readonly texture: Texture;

    constructor(private readonly def: Readonly<CardDef>, private readonly art: Texture,
        private readonly frame: CanvasImageSource | undefined, private readonly stats: Texture, private readonly landSymbols?: Texture,
        private readonly token = false, private readonly setSymbol?: Texture, width = WIDTH, private readonly crown?: Texture) {
        this.values = faceValues(def);
        this.canvas = createFaceCanvas(width);
        this.paint(this.canvas, this.values);
        this.texture = Texture.from(this.canvas, true);
        this.texture.source.autoGenerateMipmaps = true;
    }

    draw(canvas: HTMLCanvasElement, values: FaceValues, highlightedRulesText?: string) {
        if (!highlightedRulesText && sameFace(this.values, values)) {
            const ctx = canvas.getContext("2d");
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(this.canvas, 0, 0, canvas.width, canvas.height);
        } else {
            this.paint(canvas, values, highlightedRulesText);
        }
    }

    private paint(canvas: HTMLCanvasElement, values: FaceValues, highlightedRulesText?: string) {
        const ctx = canvas.getContext("2d");
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.save();
        ctx.scale(canvas.width / WIDTH, canvas.height / HEIGHT);
        ctx.beginPath();
        ctx.roundRect(0, 0, WIDTH, HEIGHT, 32);
        ctx.clip();

        if (this.frame) this.paintFront(ctx, values, this.frame, highlightedRulesText);
        else ctx.drawImage(this.art.source.resource, 0, 0, WIDTH, HEIGHT);

        if (values.power) {
            ctx.drawImage(this.stats.source.resource, statsPlate.x, statsPlate.y, statsPlate.width, statsPlate.height);
            ctx.font = cardFont(CardFont.BelerenSmallCaps, 35);
            drawLine(ctx, { x: 528, y: 840, width: 96, height: 43 }, [
                { text: values.power, ink: values.powerInk }, { text: "/", ink: normal },
                { text: values.toughness, ink: values.toughnessInk },
            ], true);
        }

        ctx.restore();
    }

    private paintFront(ctx: CanvasRenderingContext2D, values: FaceValues, frame: CanvasImageSource, highlightedRulesText?: string) {
        const { artWindow, nameBar, typeBar, rulesBox, setSymbolCenterY } = this.token ? tokenLayout : regularLayout;
        const crop = this.token ? this.def.artCrop?.token ?? this.def.artCrop?.regular : this.def.artCrop?.regular;
        const width = crop?.width ?? this.art.width;
        const height = crop?.height ?? this.art.height;
        const scale = Math.max(artWindow.width / width, artWindow.height / height);
        const sw = artWindow.width / scale;
        const sh = artWindow.height / scale;
        // Soften the printed halftone dots in the scan before the face is resized.
        ctx.save();
        ctx.imageSmoothingQuality = "high";
        ctx.filter = "blur(0.85px)";
        ctx.drawImage(this.art.source.resource, (crop?.x ?? 0) + (width - sw) / 2, (crop?.y ?? 0) + (height - sh) / 2, sw, sh,
            artWindow.x, artWindow.y, artWindow.width, artWindow.height);
        ctx.restore();
        ctx.drawImage(frame, 0, 0, WIDTH, HEIGHT);
        if (this.crown) {
            // Card Conjurer's M15 Legendary crown pack supplies the overlay bounds.
            ctx.drawImage(this.crown.source.resource, WIDTH * 41 / 1500, HEIGHT * 40 / 2100,
                WIDTH * 1418 / 1500, HEIGHT * 350 / 2100);
        }

        const cost = cardTextRuns(this.def.cost ?? "");
        const pipSize = 32;
        const pipSpacing = 34;
        const costX = nameBar.x + nameBar.width - cost.length * pipSpacing;
        ctx.font = cardFont(this.token ? CardFont.BelerenSmallCaps : CardFont.Beleren, 36);
        drawLine(ctx, { ...nameBar, width: costX - nameBar.x - (cost.length ? 5 : 0) },
            [{ text: values.name, ink: this.token ? "#fde367" : normal }], this.token);
        cost.forEach((pip, i) => {
            if (pip.symbol) drawCardSymbol(ctx, pip.symbol, costX + i * pipSpacing, 53, pipSize, SymbolPlacement.ManaCost);
            else drawLine(ctx, { x: costX + i * pipSpacing, y: nameBar.y, width: pipSize, height: nameBar.height },
                [{ text: pip.text, ink: normal }]);
        });

        const changed = "#1749bf";
        const typeParts: { text: string; ink: string }[] = [];
        if (this.token) typeParts.push({ text: "Token ", ink: normal });
        values.supertypes.forEach(word => typeParts.push({
            text: word + " ", ink: this.def.supertypes?.includes(word) ? normal : changed,
        }));
        values.types.forEach((word, i) => typeParts.push({
            text: (i ? " " : "") + word, ink: this.def.types.includes(word) ? normal : changed,
        }));
        values.subtypes.forEach((word, i) => typeParts.push({
            text: (i ? " " : " — ") + word, ink: this.def.subtypes?.includes(word) ? normal : changed,
        }));
        ctx.font = cardFont(CardFont.Beleren, 30);
        // CR 206.1–2. The expansion symbol identifies the printing and its rarity.
        let typeWidth = typeBar.width;
        if (this.setSymbol) {
            const symbol = this.setSymbol;
            const scale = Math.min(0.12 * WIDTH / symbol.width, 0.041 * HEIGHT / symbol.height);
            const width = symbol.width * scale;
            const height = symbol.height * scale;
            const left = 0.9213 * WIDTH - width;
            ctx.drawImage(symbol.source.resource, left, setSymbolCenterY - height / 2, width, height);
            typeWidth = left - typeBar.x - 8;
        }
        drawLine(ctx, { ...typeBar, width: typeWidth }, typeParts);

        if (values.manaSymbol && this.landSymbols && !highlightedRulesText) {
            // The five M15 basic land symbols share one image in WUBRG order.
            const w = this.landSymbols.width / cardColours.length;
            const h = this.landSymbols.height;
            ctx.drawImage(this.landSymbols.source.resource, cardColours.indexOf(values.manaSymbol) * w, 0, w, h,
                (WIDTH - w) / 2, rulesBox.y + (rulesBox.height - h) / 2, w, h);
        } else {
            drawRulesText(ctx, values.rulesText || highlightedRulesText, { ...rulesBox, height: rulesBox.height - (values.power ? 20 : 0) },
                values.inactiveKeywords, highlightedRulesText);
        }

        ctx.font = cardFont(CardFont.BelerenSmallCaps, 19);
        drawLine(ctx, { x: 49, y: 882, width: 450, height: 28 }, [{ text: this.def.artist, ink: "#fff" }]);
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

export function loadCardFace(def: Readonly<CardDef>, layers = frameLayers(def), width = WIDTH) {
    const { frame, rightFrame, stats, crown } = layers;
    const key = `${frameKey(layers)}@${width}`;
    let variants = faces.get(def);
    if (!variants) {
        variants = new Map();
        faces.set(def, variants);
    }
    let pending = variants.get(key);
    if (!pending) {
        const base = `${import.meta.env.BASE_URL}frames/m15/`;
        const frameBase = layers.token ? `${import.meta.env.BASE_URL}frames/token-m15/` : base;
        const back = def === faceDownCreature;
        const basic = def.supertypes?.includes(CardSupertype.Basic);
        pending = Promise.all([
            back ? loadCardBack() : loadImageFromExternalUrl(def.image_url),
            back ? undefined : loadImageFromExternalUrl(frameBase + frame + ".webp"),
            loadImageFromExternalUrl(base + stats + ".webp"),
            basic ? loadImageFromExternalUrl(base + "basic-mana.webp") : undefined,
            rightFrame ? loadImageFromExternalUrl(base + rightFrame + ".webp") : undefined,
            def.printing && !back ? loadImageFromExternalUrl(
                `${import.meta.env.BASE_URL}set-symbols/${def.printing.set}-${def.printing.rarity}.svg`) : undefined,
            crown ? loadImageFromExternalUrl(base + crown + ".webp") : undefined,
            loadCardFonts(),
        ]).then(([art, left, plate, landSymbols, right, setSymbol, crownArt]) => {
            if (art && (back || left) && plate && (!rightFrame || right) && (!crown || crownArt)) {
                const background = right ? blendLandFrames(left, right) : left?.source.resource;
                return new CardFace(def, art, background, plate, landSymbols, layers.token, setSymbol, width, crownArt);
            }
            variants.delete(key);
        });
        variants.set(key, pending);
    }
    return pending;
}
