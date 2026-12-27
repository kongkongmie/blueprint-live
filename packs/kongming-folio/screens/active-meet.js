import { openMeetContact } from '../../../src/ui/meet-navigation.js';
import { btn, esc, icon } from '../parts.js';

export function activeMeetRow({ data }) {
    const active = data.isEnabled() && data.lifeMeet?.active();
    const name = active && data.lifeMeet.contactName(active);
    return name ? btn('resume-meet', '<span class="lv-rowtext"><b>线下模式进行中 · ' + esc(name) + '</b></span>' + icon('right', 16), 'lv-entry') : '';
}

export function resumeActiveMeet({ data, ui }) {
    const active = data.lifeMeet?.active();
    if (active) return openMeetContact(data, ui, active, { sessionId: active.sessionId });
}
