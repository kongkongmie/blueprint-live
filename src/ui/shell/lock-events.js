export function createLockEvents({ privacy, state }, { render, navigate, appApi, scheduleRefresh }) {
    function onPrivacyChange({ locked, reason }) {
        if (locked) {
            state.previous = 'home';
            state.afterUnlock = state.route.id === 'settings' ? state.route.path : 'home'; // 设置改到一半，解锁后接着改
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
