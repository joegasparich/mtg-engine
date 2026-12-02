import type { CardObject } from "@engine/GameObject";
import type { CardDef } from "~/defs";
import { createFaceCanvas,faceValues,frameLayers,loadCardFace } from "./cardFace";

export function cardImage(card: CardObject | Readonly<CardDef>, width?: number) {
    const image = createFaceCanvas(width);
    const object = "characteristics" in card ? card : undefined;
    const state = object?.characteristics;
    const def = "characteristics" in card ? state.definition : card;
    const values = faceValues(def, state);
    image.setAttribute("role", "img");
    image.setAttribute("aria-label", [values.name, values.rulesText].filter(Boolean).join(". "));
    void loadCardFace(def, frameLayers(def, state, object?.card.kind), width).then(face => {
        if (face && image.isConnected) face.draw(image, values);
    });
    return image;
}
