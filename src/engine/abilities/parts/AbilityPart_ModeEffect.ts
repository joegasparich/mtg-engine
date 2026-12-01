import { AbilityPart_Effect } from "./effect/AbilityPart_Effect";

export abstract class AbilityPart_ModeEffect extends AbilityPart_Effect {
    continuous = false;

    onSignalFired(signal: string) {
        if (!this.continuous) super.onSignalFired(signal);
    }
}
