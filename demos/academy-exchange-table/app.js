const STEPS = ['member', 'role', 'activity', 'survey', 'result'];

const state = {
  step: 'member',
  isMember: false,
  role: null,
  activityId: null,
  questionnaire: null,
  matchResult: null,
};

const aiTopicOptions = [
  '内容生成',
  '客服自动化',
  '广告素材 A/B',
  'GEO/AI 可见度',
  '数据分析',
  'Agent 产品化',
  '合规文书',
  '多语言内容',
];

const overseasOptions = ['纽澳求职', '跨境电商', '本地化营销', '物流合规', '教育出海', '健康/隐私合规'];

const root = document.getElementById('app');

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderProgress() {
  const idx = STEPS.indexOf(state.step);
  return `<div class="progress" aria-hidden="true">${STEPS.map((s, i) => `<span class="dot ${i <= idx ? 'on' : ''}"></span>`).join('')}</div>`;
}

function renderMember() {
  return `
    ${renderProgress()}
    <section class="card hero">
      <h1>AI × 海外生意交流局</h1>
      <p class="lede">参考 Table for Six 的六人小桌，但不是为了吃吃喝喝——Magic Academy 会员线下见面，用小盒子里的<strong>身份卡</strong>和<strong>话题卡</strong>，把对话引向真实生意与成长。</p>
      <div class="callout success">
        <strong>会员免费参加，不额外收费。</strong>
        <span>本演示不接付款，也不会弹出任何收银入口。</span>
      </div>
      <label class="toggle-row">
        <span>我是会员（演示开关）</span>
        <input type="checkbox" id="memberToggle" ${state.isMember ? 'checked' : ''} />
        <span class="switch"></span>
      </label>
      <p class="hint">请先确认会员身份，再进入选配流程。关闭开关时「下一步」不可用。</p>
      <button type="button" class="btn primary" id="btnMemberNext" ${state.isMember ? '' : 'disabled'}>下一步</button>
    </section>
  `;
}

function renderRole() {
  const roles = [
    { id: 'student', title: '留学生', desc: '在澳新就读，想聊 AI 学业与出海机会' },
    { id: 'entrepreneur', title: '企业老板', desc: '在海外做生意，想把 AI 放进增长与交付' },
  ];
  return `
    ${renderProgress()}
  <section class="card">
      <h2>选择你的身份</h2>
      <div class="choice-grid">
        ${roles
          .map(
            (r) => `
          <button type="button" class="choice ${state.role === r.id ? 'selected' : ''}" data-role="${r.id}">
            <span class="choice-title">${r.title}</span>
            <span class="choice-desc">${r.desc}</span>
          </button>`,
          )
          .join('')}
      </div>
      <button type="button" class="btn ghost" data-back="member">上一步</button>
      <button type="button" class="btn primary" id="btnRoleNext" ${state.role ? '' : 'disabled'}>下一步</button>
    </section>
  `;
}

function renderActivity() {
  const items = Object.values(ACTIVITIES);
  return `
    ${renderProgress()}
    <section class="card">
      <h2>选择交流局</h2>
      <div class="choice-list">
        ${items
          .map(
            (a) => `
          <button type="button" class="choice wide ${state.activityId === a.id ? 'selected' : ''}" data-activity="${a.id}">
            <span class="choice-title">${a.title}</span>
            <span class="choice-desc">${a.subtitle}</span>
          </button>`,
          )
          .join('')}
      </div>
      <button type="button" class="btn ghost" data-back="role">上一步</button>
      <button type="button" class="btn primary" id="btnActivityNext" ${state.activityId ? '' : 'disabled'}>下一步</button>
    </section>
  `;
}

function renderChipGroup(name, options, selected) {
  return `
    <div class="chips" data-field="${name}">
      ${options
        .map(
          (o) => `
        <button type="button" class="chip ${selected.includes(o) ? 'on' : ''}" data-value="${escapeHtml(o)}">${escapeHtml(o)}</button>`,
        )
        .join('')}
    </div>
  `;
}

function renderSurvey() {
  const isStudent = state.role === 'student';
  const q = state.questionnaire || {
    displayName: '',
    location: '',
    school: '',
    major: '',
    industry: '',
    companyFocus: '',
    discussGoal: '',
    aiTopics: [],
    overseasTopics: [],
  };

  return `
    ${renderProgress()}
    <section class="card">
      <h2>问卷 · AI 与海外生意</h2>
      <p class="hint">仅用于本页演示配桌，不会上传或保存到服务器。</p>
      <form id="surveyForm" class="form">
        <label>称呼（演示）<input name="displayName" value="${escapeHtml(q.displayName)}" placeholder="例如：小陈" /></label>
        <label>所在城市<input name="location" value="${escapeHtml(q.location)}" placeholder="奥克兰 / 悉尼" /></label>
        ${
          isStudent
            ? `
          <label>学校<input name="school" value="${escapeHtml(q.school)}" placeholder="University of Auckland" /></label>
          <label>专业<input name="major" value="${escapeHtml(q.major)}" placeholder="Finance / CS" /></label>
        `
            : `
          <label>行业<input name="industry" value="${escapeHtml(q.industry)}" placeholder="电商 / SaaS" /></label>
          <label>公司在做什么<input name="companyFocus" value="${escapeHtml(q.companyFocus)}" placeholder="一句话描述" /></label>
        `
        }
        <p class="field-label">AI 方向（可多选）</p>
        ${renderChipGroup('aiTopics', aiTopicOptions, q.aiTopics)}
        <p class="field-label">海外市场/场景（可多选）</p>
        ${renderChipGroup('overseasTopics', overseasOptions, q.overseasTopics)}
        <label>今晚最想交流什么<textarea name="discussGoal" rows="3" placeholder="用一句话说清目标">${escapeHtml(q.discussGoal)}</textarea></label>
      </form>
      <button type="button" class="btn ghost" data-back="activity">上一步</button>
      <button type="button" class="btn primary" id="btnSurveySubmit">生成我的同桌与小盒子</button>
    </section>
  `;
}

function renderIdentityCard(person) {
  const roleLabel = person.role === 'student' ? '留学生' : '企业老板';
  return `
    <article class="id-card ${person.isYou ? 'you' : ''}">
      <header>
        <span class="pill">${roleLabel}${person.isYou ? ' · 你' : ''}</span>
        <h3>${escapeHtml(person.name)}</h3>
        <p class="sub">${escapeHtml(person.title || '')}</p>
      </header>
      <p class="loc">${escapeHtml(person.location || '')}</p>
      <p class="blurb">${escapeHtml(person.blurb || '')}</p>
      <footer>
        <span>AI：${escapeHtml((person.aiInterest || []).slice(0, 3).join('、') || '—')}</span>
      </footer>
    </article>
  `;
}

function renderLunchbox(activityId, table, reasons) {
  const deck = TOPIC_DECKS[activityId] || TOPIC_DECKS.collision;
  return `
    <section class="lunchbox">
      <div class="box-lid">
        <span class="box-logo">Magic Academy</span>
        <p>本桌小盒子 · 示例印刷物</p>
      </div>
      <div class="box-body">
        <h3>配桌说明</h3>
        <ul class="reasons">${reasons.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}</ul>
        <h3>身份卡 ×6</h3>
        <div class="id-grid">${table.map((p) => renderIdentityCard(p)).join('')}</div>
        <h3>话题卡 · 由浅入深</h3>
        <ol class="topics">
          ${deck
            .map(
              (t) => `
            <li>
              <span class="topic-level">${escapeHtml(t.level)}</span>
              <strong>${escapeHtml(t.title)}</strong>
              <p>${escapeHtml(t.prompt)}</p>
            </li>`,
            )
            .join('')}
        </ol>
      </div>
    </section>
  `;
}

function renderResult() {
  const { table, reasons, activityId } = state.matchResult;
  const activity = ACTIVITIES[activityId];
  const roleCounts = table.reduce(
    (acc, p) => {
      acc[p.role] = (acc[p.role] || 0) + 1;
      return acc;
    },
    { student: 0, entrepreneur: 0 },
  );

  return `
    ${renderProgress()}
    <section class="card result-header">
      <h2>${escapeHtml(activity.title)}</h2>
      <p>同桌 ${table.length} 人 · 学生 ${roleCounts.student} · 老板 ${roleCounts.entrepreneur}</p>
      <p class="hint">以下人物均为内置示例；真实活动将接入会员资料与审核。</p>
      <button type="button" class="btn ghost sm" id="btnRestart">从头演示</button>
    </section>
    ${renderLunchbox(activityId, table, reasons)}
    <section class="card fine-print">
      <p>再次确认：<strong>会员免费参加，不额外收费</strong>。本页无付款按钮、无收银链接。</p>
    </section>
  `;
}

function bindChips() {
  document.querySelectorAll('.chips').forEach((group) => {
    const field = group.dataset.field;
    group.querySelectorAll('.chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        chip.classList.toggle('on');
        const selected = [...group.querySelectorAll('.chip.on')].map((c) => c.dataset.value);
        state.questionnaire = { ...state.questionnaire, [field]: selected };
      });
    });
  });
}

function readSurveyForm() {
  const form = document.getElementById('surveyForm');
  if (!form) return null;
  const fd = new FormData(form);
  const aiTopics = state.questionnaire?.aiTopics || [];
  const overseasTopics = state.questionnaire?.overseasTopics || [];
  return {
    displayName: String(fd.get('displayName') || ''),
    location: String(fd.get('location') || ''),
    school: String(fd.get('school') || ''),
    major: String(fd.get('major') || ''),
    industry: String(fd.get('industry') || ''),
    companyFocus: String(fd.get('companyFocus') || ''),
    discussGoal: String(fd.get('discussGoal') || ''),
    aiTopics,
    overseasTopics,
  };
}

function render() {
  let html = '';
  switch (state.step) {
    case 'member':
      html = renderMember();
      break;
    case 'role':
      html = renderRole();
      break;
    case 'activity':
      html = renderActivity();
      break;
    case 'survey':
      state.questionnaire = state.questionnaire || readSurveyForm();
      html = renderSurvey();
      break;
    case 'result':
      html = renderResult();
      break;
    default:
      html = renderMember();
  }
  root.innerHTML = html;
  wireEvents();
}

function wireEvents() {
  const memberToggle = document.getElementById('memberToggle');
  if (memberToggle) {
    memberToggle.addEventListener('change', () => {
      state.isMember = memberToggle.checked;
      const btn = document.getElementById('btnMemberNext');
      if (btn) btn.disabled = !state.isMember;
    });
    document.getElementById('btnMemberNext')?.addEventListener('click', () => {
      if (!state.isMember) return;
      state.step = 'role';
      render();
    });
  }

  document.querySelectorAll('[data-role]').forEach((el) => {
    el.addEventListener('click', () => {
      state.role = el.dataset.role;
      render();
    });
  });
  document.getElementById('btnRoleNext')?.addEventListener('click', () => {
    if (!state.role) return;
    state.step = 'activity';
    render();
  });

  document.querySelectorAll('[data-activity]').forEach((el) => {
    el.addEventListener('click', () => {
      state.activityId = el.dataset.activity;
      render();
    });
  });
  document.getElementById('btnActivityNext')?.addEventListener('click', () => {
    if (!state.activityId) return;
    state.step = 'survey';
    state.questionnaire = null;
    render();
  });

  bindChips();

  document.getElementById('btnSurveySubmit')?.addEventListener('click', () => {
    const q = readSurveyForm();
    if (!q) return;
    if (q.aiTopics.length === 0) {
      alert('请至少选择一个 AI 方向（演示提示）');
      return;
    }
    state.questionnaire = q;
    state.matchResult = {
      activityId: state.activityId,
      ...buildTable({
        activityId: state.activityId,
        role: state.role,
        questionnaire: q,
      }),
    };
    state.step = 'result';
    render();
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
  });

  document.querySelectorAll('[data-back]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.step = btn.dataset.back;
      render();
    });
  });

  document.getElementById('btnRestart')?.addEventListener('click', () => {
    state.step = 'member';
    state.role = null;
    state.activityId = null;
    state.questionnaire = null;
    state.matchResult = null;
    render();
  });
}

render();