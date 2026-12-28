import { resolvePrompt } from '../../memory/prompts.js';
import { bondReason } from './state.js';

export function bondChatPrompt(settings, contact, bond) {
    if (!contact || contact.kind === 'group' || contact.isBrain || contact.isFarmer || contact.id === 'brain'
        || settings.rules?.bondByThem === false || bondReason(bond)) return '';
    return resolvePrompt('bond_chat', settings).text;
}
