import { showError } from '../shared.js';

export function bondView(data, c) {
    if (c && !c.isBrain && !c.isFarmer && c.kind !== 'group' && c.id !== 'brain') return data.bond?.view(c.id);
}

export function watchBond({ data, ui }, refresh, id) {
    if (!data.bond) return;
    for (const event of ['bond:changed', 'bond:request']) {
        ui.onLeave(data.on?.(event, e => {
            if (!id || id === e.contactId) refresh();
        }) ?? (() => {}));
    }
}

export async function applyBond(ctx, button, action, done) {
    if (button.disabled) return;
    button.disabled = true;
    try {
        const result = await action();
        done?.(result);
    } catch (error) {
        showError(ctx, error);
    } finally {
        button.disabled = false;
    }
}
