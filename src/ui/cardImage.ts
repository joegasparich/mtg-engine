import type { CardObject } from "@engine/GameObject";
import { createFaceCanvas,faceValues,frameLayers,loadCardFace } from "./cardFace";

export function cardImage(card: CardObject) {
    const image = createFaceCanvas();
    const state = card.characteristics;
    const def = state.definition;
    const values = faceValues(def, state);
    image.setAttribute("role", "img");
    image.setAttribute("aria-label", [values.name, values.rulesText].filter(Boolean).join(". "));
    void loadCardFace(def, frameLayers(def, state, card.card.kind)).then(face => {
        if (face && image.isConnected) face.draw(image, values);
    });
    return image;
}
