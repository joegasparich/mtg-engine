import Player,{ AutoPassMode } from "@engine/Player";

export function createAutoPassControls(player: Player, onChange: () => void) {
    const skipKey = "mtg-engine.skipPriority";
    const smartKey = "mtg-engine.smartPriority";
    const skip = document.createElement("input");
    const smart = document.createElement("input");
    skip.type = smart.type = "checkbox";

    skip.checked = player.autoPassMode === AutoPassMode.All;
    smart.checked = player.autoPassMode === AutoPassMode.Smart;
    try {
        const savedSkip = localStorage.getItem(skipKey);
        const savedSmart = localStorage.getItem(smartKey);
        if (savedSmart !== null) smart.checked = savedSmart === "true";
        if (savedSkip !== null) {
            skip.checked = savedSkip === "true";
        } else {
            // The previous control stored Smart when both checkboxes were on.
            const oldKey = "mtg-engine.autoPassMode";
            const oldMode = localStorage.getItem(oldKey);
            if (oldMode !== null) {
                skip.checked = oldMode === AutoPassMode.Smart || oldMode === AutoPassMode.All;
                smart.checked = oldMode === AutoPassMode.Smart || (oldMode === AutoPassMode.None && smart.checked);
                localStorage.setItem(skipKey, String(skip.checked));
                localStorage.setItem(smartKey, String(smart.checked));
                localStorage.removeItem(oldKey);
            }
        }
    } catch { /* Storage is optional. */ }

    const apply = () => {
        if (skip.checked) player.autoPassMode = AutoPassMode.All;
        else player.autoPassMode = smart.checked ? AutoPassMode.Smart : AutoPassMode.None;
    };
    apply();
    const change = () => {
        apply();
        try {
            localStorage.setItem(skipKey, String(skip.checked));
            localStorage.setItem(smartKey, String(smart.checked));
        } catch { /* The selection still applies to this game. */ }
        onChange();
    };
    skip.addEventListener("change", change);
    smart.addEventListener("change", change);
    const skipLabel = document.createElement("label");
    const smartLabel = document.createElement("label");
    skipLabel.append(skip, "Skip priority");
    smartLabel.append(smart, "Smart priority");
    return { skipLabel, smartLabel };
}
