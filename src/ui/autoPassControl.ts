import Player,{ AutoPassMode } from "@engine/Player";

export function createAutoPassControl(player: Player, onChange: () => void) {
    const storageKey = "mtg-engine.autoPassMode";
    const modes = Object.values(AutoPassMode);
    try {
        const saved = localStorage.getItem(storageKey);
        player.autoPassMode = modes.find(mode => mode === saved) ?? player.autoPassMode;
    } catch { /* Use the current game's setting when storage is unavailable. */ }

    const label = document.createElement("label");
    const select = document.createElement("select");
    for (const mode of modes) {
        const option = document.createElement("option");
        option.value = option.textContent = mode;
        select.append(option);
    }
    select.value = player.autoPassMode;
    select.addEventListener("change", () => {
        player.autoPassMode = modes[select.selectedIndex];
        try { localStorage.setItem(storageKey, player.autoPassMode); }
        catch { /* The selection still applies to this game. */ }
        onChange();
    });
    label.append("Auto-pass priority", select);
    return label;
}
