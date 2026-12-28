import { esc } from '../../parts.js';
import { chooseSky } from '../meet-sky.js';

export function createMemoryCard(photo) {
    const setups = new WeakMap(); // data → 过往剧情的地点与窗景

    function memoryHTML(ctx, msg, setup) {
        const sky = chooseSky({ manual: setup.sky });
        const time = new Date(msg.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
        return `<button class="lv-memory" type="button" data-msg="${esc(msg.id)}" data-act="reread:${esc(msg.id)}"><i>${photo(ctx, sky)}</i><div><b>${esc(setup.place?.trim() || '线下模式')}</b>${msg.capsule.excerpt ? '<small>正文摘录</small>' : ''}<p>${esc(msg.capsule.text)}</p><span>${esc(time)}<span>重读这一页</span></span></div></button>`;
    }
    return function memoryCard(ctx, msg, el) {
        const { data } = ctx, { lifeId } = data.context.get();
        if (!setups.has(data)) setups.set(data, new Map());
        const known = setups.get(data), key = lifeId + '/' + msg.id;
        if (!known.has(key)) {
            known.set(key, {});
            data.lifeMeet.readMeet({ lifeId, sessionId: msg.id }).then(setup => {
                known.set(key, setup);
                const node = [...el.querySelectorAll('.lv-memory')].find(n => n.dataset.act === 'reread:' + msg.id);
                if (node) node.outerHTML = memoryHTML(ctx, msg, setup);
            }).catch(() => {});
        }
        return memoryHTML(ctx, msg, known.get(key));
    };
}
