// 给某位联系人单独换气泡和头像框。只存记号，跟着联系人存档和备份走。
import { cleanDress } from '../../ui/looks/choice.js';
import { requireContact } from '../api-contacts.js';

export function createDressApi({ store, bus, kernel }) {
    return {
        /** patch = { frame, bubble }，空字符串 = 跟着外观。 */
        async setContactDress(id, patch) {
            kernel.guard();
            await store.mutatePhone(state => {
                const contact = requireContact(state, id);
                const next = cleanDress({ ...contact.dress, ...patch });
                if (Object.keys(next).length) contact.dress = next;
                else delete contact.dress;
            });
            bus.emit('contact:changed', { contactId: id });
        },
    };
}
