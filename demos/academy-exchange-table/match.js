/** @typedef {import('./data.js')} data */

/**
 * @param {string[]} a
 * @param {string[]} b
 */
function overlapScore(a, b) {
  const setB = new Set(b.map((x) => x.toLowerCase()));
  let score = 0;
  for (const item of a) {
    if (setB.has(item.toLowerCase())) score += 3;
  }
  return score;
}

/**
 * @param {object} person
 * @param {object} profile
 */
function scorePerson(person, profile) {
  let score = 0;
  score += overlapScore(person.aiInterest || [], profile.aiTopics || []);
  score += overlapScore(person.overseasFocus || [], profile.overseasTopics || []);
  if (profile.discussGoal && person.blurb) {
    const goal = profile.discussGoal.toLowerCase();
    const blurb = person.blurb.toLowerCase();
    const keywords = goal.split(/[\s,，、]+/).filter((w) => w.length > 1);
    for (const w of keywords) {
      if (blurb.includes(w)) score += 1;
    }
  }
  if (profile.industry && person.industry && profile.industry === person.industry) score += 4;
  if (profile.major && person.major && profile.major === person.major) score += 2;
  return score;
}

/**
 * @param {object[]} pool
 * @param {object} profile
 * @param {number} count
 * @param {Set<string>} excludeIds
 */
function pickTop(pool, profile, count, excludeIds) {
  const ranked = pool
    .filter((p) => !excludeIds.has(p.id))
    .map((p) => ({ person: p, score: scorePerson(p, profile) }))
    .sort((a, b) => b.score - a.score || a.person.name.localeCompare(b.person.name));
  return ranked.slice(0, count).map((r) => ({ ...r.person, matchScore: r.score }));
}

/**
 * @param {object} input
 * @returns {{ table: object[], reasons: string[], userCard: object }}
 */
function buildTable(input) {
  const { activityId, role, questionnaire } = input;
  const profile = {
    role,
  id: 'you',
    aiTopics: questionnaire.aiTopics,
    overseasTopics: questionnaire.overseasTopics,
    discussGoal: questionnaire.discussGoal,
    school: questionnaire.school,
    major: questionnaire.major,
    industry: questionnaire.industry,
  };

  const userCard = {
    id: 'you',
    role,
    name: questionnaire.displayName || (role === 'student' ? '你（留学生）' : '你（企业老板）'),
    title: role === 'student' ? `${questionnaire.major || '专业待定'} · 留学生` : `${questionnaire.industry || '行业待定'} · 企业老板`,
    location: questionnaire.location || '海外',
    blurb: questionnaire.discussGoal || '希望同桌围绕 AI 与海外生意真诚交流。',
    isYou: true,
    aiInterest: questionnaire.aiTopics,
    overseasFocus: questionnaire.overseasTopics,
  };

  const entrepreneurs = typeof SAMPLE_ENTREPRENEURS !== 'undefined' ? SAMPLE_ENTREPRENEURS : [];
  const students = typeof SAMPLE_STUDENTS !== 'undefined' ? SAMPLE_STUDENTS : [];

  /** @type {object[]} */
  let table = [userCard];
  const reasons = [];

  if (activityId === 'entrepreneur') {
    const picks = pickTop(entrepreneurs, profile, 5, new Set(['you']));
    table = [userCard, ...picks];
    reasons.push('本局为企业家交流局：同桌 6 人均为企业老板（含你）。');
    reasons.push('优先匹配与你行业、AI 兴趣、海外市场焦点相近的老板，方便共享实操语境。');
  } else if (activityId === 'student') {
    const picks = pickTop(students, profile, 5, new Set(['you']));
    table = [userCard, ...picks];
    reasons.push('本局为学生交流局：同桌 6 人均为留学生（含你）。');
    reasons.push('按专业方向、AI 学习重点与出海目标重叠度配桌，便于组队做项目或互换实习信息。');
  } else {
    const extraStudents = role === 'student' ? 2 : 3;
    const extraEntrepreneurs = role === 'student' ? 3 : 2;
    const studentPicks = pickTop(students, profile, extraStudents, new Set(['you']));
    const entPicks = pickTop(entrepreneurs, profile, extraEntrepreneurs, new Set(['you']));
    table = [userCard, ...studentPicks, ...entPicks];
    reasons.push('碰撞局：同桌同时有留学生与企业老板，方便「需求 × 年轻能力」现场碰撞。');
    reasons.push('本桌固定 3 位留学生 + 3 位企业老板（含你），保证身份多样。');
    reasons.push('在双方问卷关键词重叠（AI 场景、海外市场）较高的人选之间做互补搭配。');
  }

  const sharedAi = new Set();
  for (const p of table) {
    for (const t of p.aiInterest || []) sharedAi.add(t);
  }
  if (sharedAi.size > 0) {
    reasons.push(`共同点示例：AI 相关话题重叠包括「${[...sharedAi].slice(0, 4).join('、')}」等，利于由浅入深讨论。`);
  }

  return { table: table.slice(0, 6), reasons, userCard };
}

if (typeof module !== 'undefined') module.exports = { buildTable, scorePerson, pickTop };