import { nameKey } from '../core/dossier/schema.js';

// A loose person is their own circle, unless the phone has no explicit networks at all.
export function networkScope(state) {
    const contacts = state.contacts ?? {}, dossiers = state.appData?.dossiers ?? {};
    const active = !state.storyHome && (Object.keys(dossiers).some(id => id !== 'main') || Object.values(contacts).some(c => c.netId && c.netId !== 'main'));
    const netOf = id => !active ? 'main' : contacts[id]?.netId || ('loose:' + id);
    const labels = new Map([...new Set(Object.values(contacts).filter(c => c.kind !== 'group').map(c => netOf(c.id)).concat(Object.keys(dossiers)))].sort()
        .map((id, i) => [id, '网' + (i + 1)]));
    const label = id => labels.get(id) || '';
    const candidates = Object.values(contacts).filter(c => c.kind !== 'group' && !state.hiddenCardIds?.has(c.id));
    const roster = new Map();
    for (const [id, net] of Object.entries(dossiers)) {
        const people = [ ...(net.cast ?? []).map(row => row.name), ...Object.keys(net.people ?? {}),
            ...(state.appData?.storyPeople ?? []).filter(row => row.netId === id && !row.dismissed).map(row => row.name),
            ...(net.cardKeys ?? []).flatMap(key => (state.cardFiles?.[key]?.people ?? []).map(row => row.name)) ];
        roster.set(id, new Set(people.filter(Boolean)));
    }
    const keyOf = author => {
        if (author?.kind === 'me') return null;
        if (author?.kind === 'contact') return contacts[author.contactId] ? netOf(author.contactId) : '';
        if (author?.kind === 'npc') return author.netId || '';
        return '';
    };
    const allows = (viewer, author) => !active || author?.kind === 'me' || (viewer && keyOf(viewer) && keyOf(viewer) === keyOf(author));
    const members = ids => new Set(ids.map(netOf));
    const match = (raw, { ids = [], across = false, app, allowNpc = false } = {}) => {
        const permitted = members(ids), tag = /（(网\d+)）$/.exec(raw);
        const name = raw.replace(/（网\d+）$/, ''), wanted = tag?.[1];
        const allowed = id => (!wanted || label(id) === wanted) && (!active || app === 'weibo' || permitted.has(id));
        const hits = candidates.filter(c => (!across || ids.includes(c.id)) && allowed(netOf(c.id)) && [c.name, c.remark, ...(c.aliases ?? [])].some(v => nameKey(v) === nameKey(name)));
        if (hits.length === 1) return { kind: 'contact', contactId: hits[0].id, name: hits[0].name, ...(app === 'weibo' && { handle: hits[0].name }) };
        if (hits.length > 1 || candidates.some(c => [c.name, c.remark, ...(c.aliases ?? [])].some(v => nameKey(v) === nameKey(name)))) return false;
        if (app === 'weibo') return wanted ? false : null;
        if (!active) return null;
        const nets = [...roster].filter(([id, names]) => allowed(id) && [...names].some(n => nameKey(n) === nameKey(name))).map(([id]) => id);
        // Roster members are known even before the user adds them.
        if (nets.length === 1) return { kind: 'npc', name, netId: nets[0] };
        if (nets.length || !allowNpc) return false;
        const possible = across ? [...labels.keys()].filter(id => allowed(id)) : [...permitted].filter(allowed);
        return possible.length === 1 && (!across || !!wanted) ? { kind: 'npc', name, netId: possible[0] } : false;
    };
    const display = author => active && keyOf(author) && label(keyOf(author)) ? author.name + '（' + label(keyOf(author)) + '）' : author?.name ?? '';
    const note = active && [...labels].map(([id, tag]) => {
        const names = [...new Set([...candidates.filter(c => netOf(c.id) === id).map(c => c.name), ...(roster.get(id) ?? [])])];
        return names.length ? tag + '：' + names.join('、') : '';
    }).filter(Boolean).join('\n');
    return { active, netOf, keyOf, allows, match, display, candidates, note };
}
