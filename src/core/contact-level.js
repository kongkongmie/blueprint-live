// 聊天信息里「说话多少」「发动态多少」的存法：记在联系人身上，选回默认就删掉。
import { PERSON_LEVELS } from '../memory/person-level.js';
import { requireContact } from './api-contacts.js';
import { LiveError } from './errors.js';

export function createContactLevelApi({ store, bus }) {
    return {
        async setContactLevel(id, key, level = '') {
            if (!Object.hasOwn(PERSON_LEVELS, key) || (level && !PERSON_LEVELS[key].includes(level))) throw new LiveError('rejected', '没有这一档');
            await store.mutatePhone(state => {
                if (state.threads[id]?.kind === 'group') throw new LiveError('rejected', '请到成员的聊天信息里设');
                const contact = requireContact(state, id);
                if (contact.isBrain) throw new LiveError('rejected', '主脑的篇幅在主脑资料里设');
                if (level) contact[key] = level;
                else delete contact[key];
            });
            bus.emit('contact:changed', { contactId: id });
        },
    };
}
