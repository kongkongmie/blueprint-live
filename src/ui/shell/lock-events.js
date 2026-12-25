export function createLockEvents({ privacy, state }, { render, navigate, appApi, scheduleRefresh }) {
    function onPrivacyChange({ locked, reason }) {
        if (locked) {
            state.previous = 'home';
            state.afterUnlock = 'home';
            render();
        } else if (state.route.id === 'lock' && (reason === 'unlocked' || reason === 'credential')) {
            const target = state.afterUnlock;
            state.afterUnlock = 'home';
            navigate(target, { initial: true });
            if (state.route.id === 'home' && state.root.dataset.collapsed !== 'yes') state.pack?.onOpen?.(appApi());
        } else if (reason === 'preferences') scheduleRefresh('privacy-lock:changed');
    }

    const onActivity = event => {
        const wasLocked = state.root.dataset.locked === 'yes';
        privacy.activity();
        if (!wasLocked && privacy.isLocked()) {
            render();
            event.preventDefault();
            event.stopImmediatePropagation();
        }
    };

    return { onPrivacyChange, onActivity };
}
