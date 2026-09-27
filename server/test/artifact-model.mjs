import { randomUUID } from 'node:crypto';
export function artifactTurn(input) {
  const calls = input.messages.flatMap(m => m.tool_calls || []), used = calls.map(c => c.function.name), writes = calls.filter(c => c.function.name === 'write_file');
  const call = (name, args) => ({ role: 'assistant', tool_calls: [{ index: 0, id: 'artifact_' + randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
  if (!writes.length) return call('write_file', { path: 'components/BadgeButton.xaml.cs', content: 'using System.Windows;\nusing System.Windows.Controls;\n\nnamespace Zelos.Controls\n{\n    public partial class BadgeButton : Button\n    {\n        public static readonly DependencyProperty BadgeProperty =\n            DependencyProperty.Register("Badge", typeof(string),\n                typeof(BadgeButton), new PropertyMetadata(""));\n\n        public string Badge\n        {\n            get => (string)GetValue(BadgeProperty);\n            set => SetValue(BadgeProperty, value);\n        }\n    }\n}\n' });
  if (writes.length === 1) return call('write_file', { path: 'docs/使用说明.md', content: '# BadgeButton\n\n简洁、清晰的徽标按钮。\n\n## 使用方式\n\n在页面引入组件，设置 `Badge` 即可展示数量。\n\n```xml\n<local:BadgeButton Content="消息" Badge="12" />\n```\n\n| 属性 | 类型 | 说明 |\n| --- | --- | --- |\n| Badge | string | 徽标文字 |\n| Content | object | 按钮内容 |\n\n## 已完成\n\n- 组件依赖属性\n- 使用示例\n- 成果预览与下载\n' });
  if (!used.includes('present_files')) {
    const results = input.messages.filter(m => m.role === 'tool').map(m => typeof m.content === 'string' ? m.content : JSON.stringify(m.content));
    const ids = results.flatMap(text => [...text.matchAll(/文件 ID: ([0-9a-f-]{36})/g)].map(m => m[1]));
    if (ids.length) return call('present_files', { fileIds: ids });
  }
  if (!used.includes('read_file')) return call('read_file', { path: 'components/BadgeButton.xaml.cs' });
  if (!used.includes('finish_task')) return call('finish_task', { outcome: 'completed', summary: '按钮组件与说明已交付。', checks: [{ label: '读取交付源码', passed: true, evidence: 'read_file 返回完整 BadgeButton 依赖属性定义。' }] });
  return { role: 'assistant', content: '已完成 **BadgeButton** 组件和使用说明。\n\n组件通过依赖属性绑定徽标文字，可以直接在 XAML 中使用。右侧成果栏可以查看源码、阅读说明，并定位文件。\n\n这次是本地验收任务，已核对工具写入与读取结果，未运行 WPF 编译。' };
}
