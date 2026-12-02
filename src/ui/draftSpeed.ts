export enum DraftSpeed {
    FiveSeconds = "5",
    TwoSeconds = "2",
    OneSecond = "1",
    Fastest = "0",
}

export const draftSpeeds: [string, DraftSpeed][] = [
    ["5s per pick", DraftSpeed.FiveSeconds],
    ["2s per pick", DraftSpeed.TwoSeconds],
    ["1s per pick", DraftSpeed.OneSecond],
    ["Fastest", DraftSpeed.Fastest],
];

// The model and the human can take longer. Count from when the booster went on screen.
export function waitForDraftSpeed(started: number, control: HTMLSelectElement, getSpeed: () => DraftSpeed) {
    return new Promise<void>(resolve => {
        let timer: ReturnType<typeof setTimeout>;
        const schedule = () => {
            clearTimeout(timer);
            const remaining = Number(getSpeed()) * 1000 - (performance.now() - started);
            timer = setTimeout(() => {
                control.removeEventListener("change", schedule);
                resolve();
            }, Math.max(0, remaining));
        };
        control.addEventListener("change", schedule);
        schedule();
    });
}
