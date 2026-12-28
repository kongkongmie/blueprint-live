import { faceNote } from '../avatar/box.js';
import { bondView } from '../bond/state.js';
import { bondNote } from '../bond/chat.js';
import { lookFor, shownName } from '../../../../src/apps/kit.js';
import { agreementCandidateCard, agreementPin, btn, empty, esc, go, heading, icon, messageBubble, timeSeparator, typingIndicator } from '../../parts.js';
import { brainWelcome } from '../brain.js';
import { stayCard } from '../stay.js';
import { backdrop } from '../backgrounds.js';
import { importHint } from '../saves.js';
import { experienceCapsule, placeExperiences } from '../experiences.js';
import { groupSpeakers, personFace } from '../person-home.js';
import { roundLine } from '../round.js';
import { memoryCard } from '../life-meet.js';
import { archiveBar } from './archive-reader.js';
import { chatHeading, resumeBanner, topActions } from './chat-header.js';

export function createThreadRenderer(page) {
    const { ctx, data, id, life, el, locked, select, cards, batching } = page;
    return function bodyHTML(v) {
        const c = v.contact;
        if (!c) return heading({ back: 'list', title: '联系人不存在' });
        const name = shownName(c);
        const bond = bondView(data, c);
        const contactAvatar = data.getContactAvatar?.(c.id) ?? '';
        const userAvatar = data.getUserProfile?.()?.avatar ?? '';
        const m = v.meeting;
        const { topAct, lifeGroup } = topActions(page, v, c);
        const people = c.kind === 'group' ? groupSpeakers(data, [...c.participantIds, ...v.items.flatMap(it => it.msg?.from ?? [])]) : null;
        // 群聊不放经历胶囊：约定与线下模式都是私下的记录。
        page.experiences = v.floor && c.kind !== 'group' ? data.experiences?.list(c.id) ?? [] : [];
        const canSettle = v.enabled && (!v.floor || (!v.floor.generating && !v.floor.readOnly && !v.floor.historical)) && !locked();
        const slots = placeExperiences(v.items, page.experiences);
        const capsuleAt = at => slots.has(at) ? experienceCapsule(page.experiences[slots.get(at)], slots.get(at)) : '';
        // 换了气泡或头像框，每条的 HTML 都会变，patch-thread 自然全换；没换就一条不动。
        const mineLook = lookFor(ctx.theme?.prefs, 'me'), looks = new Map();
        const lookOf = it => {
            if (it.mine) return mineLook;
            const from = people ? it.msg.from : c.id;
            if (!looks.has(from)) looks.set(from, lookFor(ctx.theme?.prefs, 'ta', people ? data.getContact(from) : c));
            return looks.get(from);
        };
        const messageHTML = it => {
            if (bond && it.msg?.bondNote) return bondNote(it.msg, bond, canSettle);
            if (it.type === 'sep') return timeSeparator(it.label);
            if (it.type === 'archive_sep') return `<div class="lv-archive-divider"><span>${esc(it.label)}</span></div>`;
            if (life && it.msg?.capsule?.candidates) { cards.set(it.msg.id, it.msg); return memoryCard(ctx, it.msg, el); }
            if (it.msg?.kind === 'avatar') return faceNote(it.msg, people ? people(it.msg).label : 'TA');
            if (it.msg?.kind === 'stay') return stayCard(it.msg);
            if (people && !it.mine) {
                const { label, face } = people(it.msg);
                return messageBubble({ ...it, msg: { ...it.msg, speaker: label } }, { peerFace: face, contact: c, canSettle, draw: data.draw, look: lookOf(it) });
            }
            const peerFace = !c.isBrain && !it.mine && !it.continued ? personFace(c, contactAvatar) : '';
            return messageBubble(it, { peerFace, contact: c, contactAvatar, userAvatar, perspective: c.perspective === true, canSettle, canCall: !!life && c.kind !== 'group', draw: data.draw, look: lookOf(it) });
        };
        const pickRow = select.rows();
        const marks = !select.active() && data.rounds && data.getSettings().developerMode === true && data.getSettings().rules?.showRounds !== false ? data.rounds.marks(id) : {};
        // 还在一条条冒出来的这一轮先不写，等说完再落在最后一条下面
        const lastTurn = v.typing && v.items.findLast(it => it.msg && !it.mine)?.msg.turnId;
        const roundOf = it => (it.msg && marks[it.msg.id] && !(lastTurn && it.msg.turnId === lastTurn) ? roundLine(it.msg.id, marks[it.msg.id]) : '');
        const plot = v.floor && !select.active() && data.getSettings().developerMode === true ? data.plotMemory?.() : null;
        const trace = it => {
            const t = plot?.marks?.[it.msg?.id];
            if (!t) return '';
            const z = t.zones;
            return '<div class="lv-note lv-chatnote" data-plot-trace style="line-height:1.6;overflow-wrap:anywhere;font-size:12px;font-variant-numeric:tabular-nums">'
                + '本轮 +' + t.added + ' T · ' + esc(t.outcome) + (t.pressure ? ' · 预算紧张' : '')
                + '<br>跨楼未小结 ' + t.tail + ' / ' + t.small + ' T · 还差 ' + t.left + ' T'
                + '<br>待归档 ' + t.covered + ' T · 大总结 ' + t.n + ' / ' + t.large + ' T'
                + '<br>正文约 ' + t.used + ' T · 大总结 ' + z.summary + ' · 纪事 ' + z.phone
                + '<br>未覆盖原文 ' + z.tail + ' · 近期原文 ' + z.recent
                + (t.compress ? '<br>大总结已触发' : '') + '</div>';
        };
        const items = v.items.map((it, at) => capsuleAt(at) + pickRow(it, messageHTML(it)) + roundOf(it) + trace(it)).join('') + capsuleAt(v.items.length);
        const arch = v.archive ?? { hasMore: false, loadedShards: 0, remainingCount: 0, loading: false, error: '' };
        const archive = archiveBar(arch);
        const notice = !v.enabled ? '' : (v.error ? `<div class="lv-errorline" role="status">${esc(v.error.message)}${v.error.hint ? `<small class="lv-errorhint">${esc(v.error.hint)}</small>` : ''}${v.error.kind === 'timeout' ? ` ${go('settings/lines/chat', '检查模型', 'lv-link')}` : ''}${v.error.kind === 'unconfigured' ? ` ${go('settings/lines/chat', '检查模型', 'lv-link')}` : ''}</div>` : '');
        const unconfigured = v.enabled && !v.transport.configured ? data.capabilities?.localTools ? '<div class="lv-note lv-chatnote"><button class="lv-btn lv-link" data-local-book="lines">先接好模型，TA 才能回你</button></div>' : `<div class="lv-note lv-chatnote">还没接模型，消息发出去 TA 也收不到。${go('settings/lines/chat', '去接模型', 'lv-link')}</div>` : '';
        const pokeBar = v.enabled && v.isQuietPresence
            ? `<div class="lv-poke-bar lv-chatnote"><span>${c.presence === 'asleep' ? '对方可能睡了，消息会等 TA 醒来再回' : '对方在忙，消息会等 TA 有空再回'}</span>${btn('poke', '戳一戳', 'lv-paperbtn')}</div>`
            : '';
        return chatHeading(page, v, { c, name, lifeGroup, contactAvatar, people, topAct })
            + resumeBanner(page)
            + importHint(data, id) + agreementPin(v.pin) + unconfigured + pokeBar
            + (m.active && !m.pending ? btn('recap', `查看带进正文的近况 ${icon('right', 13)}`, 'lv-recap') : '')
            + `${backdrop(ctx, 'chat:' + id)}<div class="lv-thread lv-scroll">${archive}${items || (arch.hasMore ? '' : c.isBrain ? brainWelcome(v, data.brain.wall?.(), data.brain.get?.().callMe) : lifeGroup ? empty({ title: '群建好了', desc: '说句话，或者先看他们聊。', actionHTML: v.enabled && !v.typing ? btn('watch', '看他们聊', 'lv-paperbtn') : '' }) : empty({ title: '暂无聊天记录', desc: v.floor?.historical ? '截至这一楼，还没有手机消息。' : v.floor ? '手机跟着正文这一楼走，用剧情里的时间。' : batching() ? '按回车先攒着，点发送一起发给 TA。' : '说点什么吧。' }))}${v.enabled ? v.candidates.map(a => agreementCandidateCard(a, { enabled: !locked(), editable: !!v.floor })).join('') : ''}${v.typing ? typingIndicator(name, c.kind === 'group') : ''}${notice}</div>`;
    };
}
