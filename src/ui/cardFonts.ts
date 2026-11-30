export enum CardFont {
    Beleren = "Beleren",
    BelerenSmallCaps = "Beleren Small Caps",
    MPlantin = "MPlantin",
}

const files: Record<CardFont, string> = {
    [CardFont.Beleren]: "beleren-b.ttf",
    [CardFont.BelerenSmallCaps]: "beleren-bsc.ttf",
    [CardFont.MPlantin]: "mplantin.ttf",
};

export function cardFont(family: CardFont, size: number) {
    return `${size}px "${family}", Georgia, serif`;
}

let loading: Promise<void[]>;

// A canvas texture keeps the glyphs used at paint time, even after a font finishes loading.
export function loadCardFonts() {
    if (typeof FontFace === "undefined") return;
    loading ??= Promise.all(Object.entries(files).map(async ([family, file]) => {
        const font = new FontFace(family, `url("${import.meta.env.BASE_URL}fonts/${file}")`);
        try {
            document.fonts.add(await font.load());
        } catch (error) {
            console.warn(`Could not load card font ${family}:`, error);
        }
    }));
    return loading;
}
