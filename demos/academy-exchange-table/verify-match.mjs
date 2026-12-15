import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const sandbox = { module: { exports: {} }, exports: {} };
const load = (file) => {
  const code = readFileSync(join(__dirname, file), 'utf8');
  const ctx = vm.createContext({ ...sandbox, SAMPLE_ENTREPRENEURS: undefined, SAMPLE_STUDENTS: undefined, ACTIVITIES: undefined, TOPIC_DECKS: undefined, module: { exports: {} }, exports: {} });
  vm.runInContext(code, ctx);
  return { ...ctx.module.exports, ...pickGlobals(ctx) };
};

function pickGlobals(ctx) {
  const g = {};
  for (const k of ['SAMPLE_ENTREPRENEURS', 'SAMPLE_STUDENTS', 'ACTIVITIES', 'TOPIC_DECKS', 'buildTable']) {
    if (ctx[k] !== undefined) g[k] = ctx[k];
  }
  return g;
}

// load data then match
const dataCtx = vm.createContext({ module: { exports: {} }, exports: {} });
vm.runInContext(readFileSync(join(__dirname, 'data.js'), 'utf8'), dataCtx);
const matchCtx = vm.createContext({
  module: { exports: {} },
  exports: {},
  SAMPLE_ENTREPRENEURS: dataCtx.SAMPLE_ENTREPRENEURS,
  SAMPLE_STUDENTS: dataCtx.SAMPLE_STUDENTS,
});
vm.runInContext(readFileSync(join(__dirname, 'match.js'), 'utf8'), matchCtx);
const { buildTable } = matchCtx.module.exports;

const baseQ = {
  aiTopics: ['数据分析'],
  overseasTopics: ['纽澳求职'],
  discussGoal: '测试',
};

function countRoles(table) {
  return table.reduce(
    (a, p) => {
      a[p.role] = (a[p.role] || 0) + 1;
      return a;
    },
    { student: 0, entrepreneur: 0 },
  );
}

const cases = [
  { activityId: 'entrepreneur', role: 'entrepreneur' },
  { activityId: 'student', role: 'student' },
  { activityId: 'collision', role: 'student' },
  { activityId: 'collision', role: 'entrepreneur' },
];

for (const c of cases) {
  const { table } = buildTable({ ...c, questionnaire: baseQ });
  const counts = countRoles(table);
  console.log(c.activityId, c.role, counts, 'size', table.length);
}