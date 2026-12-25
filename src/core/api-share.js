// api 子模块：真实分享（「逛」公开榜单；总闸 / 首次同意 / 联系人开关 / 每日抓取次数）。
import { searchAllowed } from '../media/search.js';
import { LiveError } from './errors.js';

export function createShareApi({ host, store, bus, getSettings, getComposedState, search }) {
    return {
        /** { enabled, consent, used, limit, remaining, notice, available, sources:[{ id, label, fetchedAt, count }] } */
        getSearchStatus: () => search.status(),
        /** 首次真搜前的明确同意：必须字面 true；传 false 等于撤回同意。 */
        async consentRealSearch(confirmed) {
            await store.mutateSettings(s => { s.share.consent = confirmed === true; if (confirmed === true) s.share.realSearch = true; });
            bus.emit('world:changed', { searchConsent: confirmed === true });
            if (confirmed === true) search.refreshDue().catch(() => {}); // 同意后先刷一个源，第一轮聊天就有得挑
            return search.status();
        },
        /** 手动「刷一下」：立刻补一个最久没更新的源（计入每日次数）。返回抓到的条数，没开 / 没额度时为 null 或 0。 */
        async refreshFeeds() {
            const n = await search.refreshDue({ force: true });
            bus.emit('world:changed', { feeds: true });
            return n;
        },
        /** 联系人「允许现实联网分享」：true / false / null（null = 跟随总开关）。 */
        async setContactWebShare(contactId, value) {
            if (![true, false, null].includes(value)) throw new LiveError('rejected', '只能是 开 / 关 / 跟随默认');
            await store.mutatePhone(p => {
                const c = p.contacts[contactId];
                if (!c) throw new LiveError('unknown', `没有这个联系人：${contactId}`);
                c.allowWebShare = value;
            });
            bus.emit('contact:changed', { contactId });
        },
        /** 此刻这个联系人能不能真搜（界面显示用）。 */
        canContactSearch(contactId) {
            const curChatId = host.getChatId?.();
            const view = getComposedState(curChatId);
            const c = view.contacts[contactId];
            if (!c) return false;
            return searchAllowed({ settings: getSettings(), contact: c });
        },
    };
}
