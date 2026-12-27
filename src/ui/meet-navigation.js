export function sameMeetContact(a, b) {
    return !!a && !!b && a.lifeId === b.lifeId && a.contactId === b.contactId;
}

export async function openMeetContact(data, ui, target, { current = () => true, sessionId, beforeNavigate } = {}) {
    const valid = () => current() && data.isEnabled() && data.lifeMeet.contactName(target);
    if (!target || !valid()) return;
    try {
        if (target.lifeId !== data.context.get().lifeId) {
            if (target.lifeId === 'brain') await data.brain.open();
            else await data.context.enterLife(target.lifeId);
        }
        if (!valid()) return;
        const active = data.lifeMeet.active();
        const writing = sameMeetContact(active, target);
        if (sessionId && (!writing || active.sessionId !== sessionId)) return;
        beforeNavigate?.();
        ui.navigate('chat/' + target.contactId + (writing ? '/pages' : ''));
    } catch (error) {
        if (valid()) ui.toast(error.message || '未能打开线下模式');
    }
}
