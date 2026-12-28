import { PROMPT_LABELS } from '../../prompts/templates.js';
import { describePromptModules, lintPrompt, previewPrompt, previewScene } from '../memory/prompt-workshop.js';
import { makeId } from '../storage/schema.js';
import { SCENES, defaultLayout, normalizeLayouts, validateLayout } from '../memory/prompt-layout.js';
// api 子模块：外部可管理提示词（列出 / 取当前 / 覆写 / 重置 / 导入导出）。
import { PROMPT_AMOUNTS } from '../memory/person-level.js';
import { exportPromptBundle, listPromptTemplates, promptBase, resolvePrompt, validatePromptLabels, validatePromptOverrides } from '../memory/prompts.js';

export function createPromptsApi(ctx) {
    const { store, bus, getSettings } = ctx;
    const checkKind = kind => {
        if (!Object.hasOwn(SCENES, kind)) throw new Error('未知场景');
    };
    async function setPromptLayout(kind, layout) {
        checkKind(kind);
        const clean = validateLayout(layout, kind);
        await store.mutateSettings(s => { s.prompts.layouts[kind] = clean; });
        bus.emit('prompt:changed', { kind });
    }
    const api = {
        getPromptLayout(kind) {
            checkKind(kind);
            return normalizeLayouts(getSettings().prompts?.layouts)[kind];
        },
        setPromptLayout,
        resetPromptLayout: kind => setPromptLayout(kind, defaultLayout(kind)),
        listPromptTemplates: () => listPromptTemplates(getSettings()),
        getPromptTemplate: id => resolvePrompt(id, getSettings()),
        async setPromptOverride(id, patch) {
            if (resolvePrompt(id, null).locked) throw new Error('主脑人格由作者写定，只能挑选，不能修改');
            await store.mutateSettings(s => {
                const cur = s.prompts.overrides ??= {};
                const cleaned = validatePromptOverrides({ [id]: { ...(cur[id] ?? {}), ...(patch ?? {}), base: promptBase(id) } });
                if (cleaned[id]) cur[id] = cleaned[id]; else delete cur[id];
            });
            bus.emit('prompt:changed', { id });
            return resolvePrompt(id, getSettings());
        },
        async resetPromptOverride(id = null) {
            await store.mutateSettings(s => {
                s.prompts.overrides ??= {};
                if (id) delete s.prompts.overrides[id];
                else s.prompts.overrides = {};
            });
            bus.emit('prompt:changed', { id });
            return listPromptTemplates(getSettings());
        },
        exportPromptOverrides: () => exportPromptBundle(getSettings()),
        async importPromptOverrides(bundle) {
            const clean = validatePromptOverrides(bundle);
            await store.mutateSettings(s => {
                s.prompts.overrides = clean;
                if (bundle?.labels) s.prompts.labels = validatePromptLabels(bundle.labels);
                if (bundle?.layouts) s.prompts.layouts = normalizeLayouts(bundle.layouts);
            });
            bus.emit('prompt:changed', { id: '*' });
            return listPromptTemplates(getSettings());
        },
    };
    const prompts = createWorkshop(ctx);
    Object.assign(prompts, {
        save: api.setPromptOverride,
        exportBundle: api.exportPromptOverrides,
        importBundle: api.importPromptOverrides,
        normalizeBundle: promptSet,
        contacts: () => Object.values(ctx.getComposedState?.()?.contacts ?? {}).map(({ id, name }) => ({ id, name })),
        persona: () => ctx.brain?.api.get().persona,
        setPersona: persona => ctx.brain.api.update({ persona }),
        async reset(ids) {
            await store.mutateSettings(({ prompts }) => {
                if (ids) {
                    for (const id of ids) delete prompts.overrides[id];
                } else {
                    prompts.overrides = {};
                    prompts.labels = {};
                    prompts.layouts = normalizeLayouts();
                }
            });
            bus.emit('prompt:changed', { id: '*' });
        },
        async saveLabels(patch) {
            await store.mutateSettings(({ prompts }) => {
                const labels = prompts.labels ??= {};
                for (const [key, value] of Object.entries(validatePromptLabels(patch))) {
                    if (value === PROMPT_LABELS[key]) delete labels[key];
                    else labels[key] = value;
                }
            });
            bus.emit('prompt:changed', { id: '*' });
        },
        async tryOnce(id, options, signal) {
            ctx.kernel.guard();
            const { messages } = prompts.preview(id, options);
            const reply = await ctx.subApi.request({ messages, manual: false, purpose: 'live-chat', priority: 'interactive', signal });
            return reply.text;
        },
    });
    return { ...api, prompts };
}

function promptSet(data) {
    return {
        overrides: validatePromptOverrides(data?.overrides),
        labels: validatePromptLabels(data?.labels),
        layouts: normalizeLayouts(data?.layouts),
    };
}

function createWorkshop({ store, bus, getSettings, getComposedState }) {
    const mutate = async (change, event = {}) => {
        const value = await store.mutateSettings(settings => change(settings.prompts));
        bus.emit('prompt:changed', event);
        return value;
    };
    const nameOf = name => {
        const clean = String(name ?? '').trim().slice(0, 100);
        if (!clean) throw new Error('请填写方案名称');
        return clean;
    };
    const getSet = (prompts, id) => {
        const entry = prompts?.sets?.find(set => set.id === id);
        if (!entry) throw new Error('找不到提示词方案');
        return entry;
    };
    async function add(name, bundle) {
        const id = makeId('prompt-set');
        const label = nameOf(name);
        await mutate(prompts => {
            (prompts.sets ??= []).push({ id, name: label, ...promptSet(bundle ?? prompts) });
        });
        return id;
    }
    const check = key => {
        if (!Object.hasOwn(PROMPT_LABELS, key)) throw new Error('未知档案标题');
    };
    return {
        modules: () => describePromptModules(getSettings()),
        getAmount: () => getSettings().rules.promptProfile.amount ?? 'more',
        async setAmount(amount) {
            if (!PROMPT_AMOUNTS.includes(amount)) throw new Error('未知篇幅档位');
            await store.mutateSettings(settings => { settings.rules.promptProfile.amount = amount; });
            bus.emit('prompt:changed', { amount });
        },
        labels: () => Object.fromEntries(Object.entries(PROMPT_LABELS).map(([key, value]) => {
            const overrides = getSettings().prompts?.labels ?? {};
            return [key, { default: value, current: overrides[key] ?? value, overridden: Object.hasOwn(overrides, key) }];
        })),
        setLabel(key, text) {
            check(key);
            if (typeof text !== 'string') throw new Error('标题必须是文字');
            return mutate(prompts => { (prompts.labels ??= {})[key] = text.slice(0, 12_000); }, { key });
        },
        resetLabel(key) {
            if (key !== undefined) check(key);
            return mutate(prompts => {
                if (key === undefined) prompts.labels = {};
                else if (prompts.labels) delete prompts.labels[key];
            }, { key });
        },
        lint: lintPrompt,
        preview(id, { contactId, draft } = {}) {
            const view = getComposedState?.();
            return previewPrompt(id, { settings: getSettings(), view, contactId: contactId ?? Object.keys(view?.contacts ?? {})[0], draft });
        },
        /** 任意场景的整份试拼：messages、每条词条的全文和用量。 */
        scene(scene, contactId) {
            const view = getComposedState?.();
            return previewScene(scene, { settings: getSettings(), view, contactId: contactId ?? Object.keys(view?.contacts ?? {})[0] });
        },
        sets: {
            list: () => (getSettings().prompts?.sets ?? []).map(({ id, name }) => ({ id, name })),
            save: name => add(name),
            apply: id => mutate(prompts => {
                const next = promptSet(getSet(prompts, id));
                const before = { id: 'before-apply', name: '应用前的样子', ...promptSet(prompts) };
                prompts.sets = [before, ...prompts.sets.filter(set => set.id !== before.id)];
                Object.assign(prompts, next);
            }),
            rename: (id, name) => mutate(prompts => { getSet(prompts, id).name = nameOf(name); }),
            remove: id => mutate(prompts => {
                getSet(prompts, id);
                prompts.sets = prompts.sets.filter(set => set.id !== id);
            }),
            export(id) {
                const entry = getSet(getSettings().prompts, id);
                return { kind: 'blueprint-live-prompts', version: 1, name: entry.name, ...promptSet(entry) };
            },
            import: bundle => add(bundle?.name ?? '导入的提示词方案', { ...bundle, overrides: validatePromptOverrides(bundle) }),
        },
    };
}
