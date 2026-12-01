// 官网导航逻辑：左侧任务栏树形导航 ↔ 右侧内容区切换
document.querySelectorAll('.nav-item, .nav-sub').forEach((item) => {
  item.addEventListener('click', () => {
    const view = item.dataset.view;
    if (!view) return; // 入口组等无视图项：不切换内容
    // 高亮当前项（子项与一级项互斥高亮）
    document.querySelectorAll('.nav-item, .nav-sub').forEach((n) => n.classList.remove('on'));
    item.classList.add('on');
    // 切换内容视图
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    const target = document.getElementById('view-' + view);
    if (target) { target.classList.add('active'); window.scrollTo(0, 0); }
    // 移动端：点击后收起侧栏
    if (window.innerWidth <= 820) document.body.classList.remove('nav-open');
  });
});

// 灵魂层 / 技术层 分组折叠与展开
document.querySelectorAll('.fn-label.toggle').forEach((label) => {
  label.addEventListener('click', () => {
    const group = label.closest('.fn-group');
    if (!group) return;
    group.classList.toggle('collapsed');
    const caret = label.querySelector('.caret');
    if (caret) caret.textContent = group.classList.contains('collapsed') ? '▸' : '▾';
  });
});

// 移动端侧栏开关
const btn = document.getElementById('navToggle');
if (btn) btn.addEventListener('click', () => document.body.classList.toggle('nav-open'));
