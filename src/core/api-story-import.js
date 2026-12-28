// api 子模块：正文正则 21「手机消息」隔离导入（规则与解析见 memory/story-import.js 顶部注释，契约见 架构\02 §八）。
// 只读当前正文（host.getChat），写手机消息只经 store.mutatePhone、写待确认只经 store.mutateChat（都是串行写队列）。
// 总开关关：模块不激活、不监听、不扫描、不写盘；写类 api 直接拒绝（读待确认列表不受限）。
// 监听只用 MESSAGE_RECEIVED / SWIPED / DELETED / EDITED / CHAT_CHANGED / GENERATION_ENDED，不碰 GENERATION_STARTED（那个只归预设桥）。
import { createContactIdFor } from './contact-candidates.js';
import { createImportBindings } from './story-import/import-bindings.js';
import { createImportConfirmation } from './story-import/import-confirmation.js';
import { createImportPeople } from './story-import/import-people.js';
import { createImportSync, describeStoryImport } from './story-import/import-sync.js';

export { describeStoryImport };

export function createStoryImportModule(ctx) {
    const { host, store, kernel, clock, bus, getComposedState, logger } = ctx;
    let offs = [];
    const contactIdFor = createContactIdFor(ctx);
    const context = { ctx, host, store, kernel, clock, bus, getComposedState, contactIdFor };
    const people = createImportPeople(context);
    const bindings = createImportBindings(context, people);
    const sync = createImportSync(context, people, bindings);
    const api = createImportConfirmation(context, people, bindings, sync);

    const module = {
        id: 'story-import',
        activate() {
            if (offs.length) return;
            const run = () => { sync().catch(e => logger?.warn?.('[蓝图Live] 正文手机消息导入失败', e)); };
            const t = host.eventTypes ?? {};
            for (const ev of [t.MESSAGE_RECEIVED, t.MESSAGE_SWIPED, t.MESSAGE_DELETED, t.MESSAGE_EDITED, t.CHAT_CHANGED, t.GENERATION_ENDED].filter(Boolean)) offs.push(host.on(ev, run));
            // 用户在手机里新建 / 确认了联系人：对当前正文已有楼层补扫一次，并把同名待确认并入
            offs.push(bus.on('contact:changed', run));
            run(); // 关着期间正文可能写过
        },
        deactivate() { for (const off of offs) off?.(); offs = []; },
        dispose() { for (const off of offs) off?.(); offs = []; },
    };

    return { api, module, sync };
}
