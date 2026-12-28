// 内置 App 登记（与第三方走同一个 registerApp 口）。
// P1 开放：消息、通讯录、个性化、设置；P2 转正：天气、TA 的日程；P4+ 暂留「敬请期待」。
export const BUILTIN_APPS = [
    { id: 'list', name: '消息', iconName: 'list', visibility: 'private', phase: 1 },
    { id: 'contacts', name: '通讯录', iconName: 'contacts', visibility: 'relationship', phase: 1 },
    { id: 'my-info', name: '我的信息', iconName: 'pen', visibility: 'private', phase: 3 },
    { id: 'weather', name: '天气', iconName: 'weather', visibility: 'public', phase: 2 },
    { id: 'fruit-time', name: '果实时间', iconName: 'fruit-time', visibility: 'relationship', phase: 3, lifeOnly: true },
    { id: 'schedule', name: 'TA 的日程', iconName: 'schedule', visibility: 'relationship', phase: 2 },
    { id: 'mail', name: '信箱', iconName: 'envelope', visibility: 'relationship', phase: 4, lifeOnly: true },
    { id: 'diary', name: '日记', iconName: 'book', visibility: 'relationship', phase: 4, lifeOnly: true },
    { id: 'diy', name: '个性化', iconName: 'diy', visibility: 'public', phase: 1 },
    { id: 'settings', name: '设置', iconName: 'settings', visibility: 'private', phase: 1 },
    { id: 'moments', name: '朋友圈', iconName: 'moments', visibility: 'relationship', phase: 3 },
    { id: 'weibo', name: '微博', iconName: 'weibo', visibility: 'public', phase: 3 },
    { id: 'feats', name: '成就', iconName: 'feats', visibility: 'private', phase: 3 },
    { id: 'plaza', name: '广场', iconName: 'plaza', visibility: 'private', phase: 3 },
    { id: 'group', name: '群聊', iconName: 'group', visibility: 'relationship', phase: 4, comingSoon: true },
    { id: 'music', name: '一起听', iconName: 'music', visibility: 'relationship', phase: 5, comingSoon: true },
    { id: 'wallet', name: '钱包', iconName: 'wallet', visibility: 'private', phase: 5, comingSoon: true },
    { id: 'apps', name: '应用管理', iconName: 'apps', visibility: 'public', phase: 5, comingSoon: true },
];

export function registerBuiltinApps(registerApp) {
    for (const app of BUILTIN_APPS) {
        registerApp({ ...app, builtin: true, hideFromHome: !!app.comingSoon, render() { /* 由版式包 screens 或「敬请期待」页绘制 */ } });
    }
}
