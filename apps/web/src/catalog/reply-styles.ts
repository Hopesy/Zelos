export const replyStyles = [
  { id: 'default', name: '默认', icon: 'SlidersHorizontal', description: '根据问题，自然调整', sample: '先明确目标，再拆成几项可以执行的小任务，逐项推进。' },
  { id: 'concise', name: '简洁', icon: 'List', description: '直奔重点，精炼直接', sample: '确定目标 → 拆分任务 → 排优先级 → 开始执行。' },
  { id: 'professional', name: '专业', icon: 'Briefcase', description: '严谨清晰，有理有据', sample: '建议先确定交付目标与验收标准，再按依赖关系安排任务和检查节点。' },
  { id: 'friendly', name: '友好', icon: 'MessageCircle', description: '自然亲切，耐心交流', sample: '我们可以先从最容易的一步开始：写下你最想完成的事，再一起拆成小任务。' },
  { id: 'detailed', name: '详细', icon: 'FileText', description: '充分解释，结合示例', sample: '第一步，明确最终成果，例如一份报告。第二步，把它拆成资料收集、大纲、初稿和校对。第三步，为每项任务安排时间。' },
  { id: 'creative', name: '创意', icon: 'Sparkles', description: '打开思路，探索可能', sample: '可以把目标画成一张路线图：终点是成果，每个路标是一项小任务。先走最清晰的一段，再逐步补全地图。' },
];

export const replyStyleOptions = replyStyles.map(style => ({ value: style.id, label: style.name }));
