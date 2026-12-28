// 自动头像：给宿主递存档里的随机盐，让发出去的种子认不出聊天和名字。
import { avatarApi } from './avatar/api.js';
import { ownApi } from './own/api.js';
import { newId } from './uuid.js';

export function createFaceApi(ctx) {
    const { host, store, kernel, bus } = ctx;
    let fresh = '', writing = null;
    /** 第一次用到时生成，跟着存档同步，换设备头像不变。没写进去之前先用同一份。 */
    function salt() {
        const saved = store.getSettings().faceSalt;
        if (saved) return saved;
        const value = fresh ||= newId();
        writing ??= store.mutateSettings(s => { s.faceSalt ||= value; })
            .then(() => { fresh = ''; }, () => {}) // 写不进去就留着，下次再试
            .finally(() => { writing = null; });
        return value;
    }
    return {
        avatarBox: avatarApi(ctx),
        own: ownApi(ctx),
        npcFace: (name, sex, style) => host.npcFace?.(name, sex, style, salt()),
        async changeNpc(...args) {
            kernel.guard();
            await host.changeNpc(...args);
            bus.emit('contact:changed', { avatar: true });
        },
    };
}
