import { chromium, devices } from 'playwright';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = join(__dirname, 'screenshots');

function startStaticServer(root) {
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const path = req.url === '/' ? '/index.html' : req.url.split('?')[0];
      const file = join(root, path);
      if (!existsSync(file)) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      const ext = path.slice(path.lastIndexOf('.'));
      res.writeHead(200, { 'Content-Type': mime[ext] || 'text/plain' });
      res.end(readFileSync(file));
    });
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

async function runFlow(page, baseUrl, { roleLabel, activityTitle, discussGoal }) {
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.locator('label.toggle-row').click();
  await page.getByRole('button', { name: '下一步' }).click();
  await page.getByRole('button', { name: roleLabel, exact: false }).click();
  await page.locator('#btnRoleNext').click();
  await page.getByRole('button', { name: activityTitle, exact: false }).click();
  await page.locator('#btnActivityNext').click();
  await page.locator('.chips[data-field="aiTopics"] .chip').first().click();
  await page.locator('textarea[name="discussGoal"]').fill(discussGoal);
  await page.getByRole('button', { name: '生成我的同桌与小盒子' }).click();
  await page.waitForSelector('.lunchbox');
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const { server, port } = await startStaticServer(__dirname);
  const browser = await chromium.launch();
  const base = `http://127.0.0.1:${port}`;

  const flows = [
    {
      file: 'entrepreneur-table.png',
      roleLabel: '企业老板',
      activityTitle: '企业家交流局',
      discussGoal: '用 AI 提升跨境客服与广告素材效率',
    },
    {
      file: 'student-table.png',
      roleLabel: '留学生',
      activityTitle: '学生交流局',
      discussGoal: '组队做 AI 作品集并找纽澳实习',
    },
    {
      file: 'collision-table.png',
      roleLabel: '留学生',
      activityTitle: '学生和企业家碰撞局',
      discussGoal: '希望遇到需要数据能力的海外小老板',
    },
  ];

  try {
    for (const flow of flows) {
      const context = await browser.newContext({ ...devices['iPhone 13'] });
      const page = await context.newPage();
      await runFlow(page, base, flow);
      await page.screenshot({ path: join(OUT, flow.file), fullPage: true });
      await context.close();
      console.log('wrote', flow.file);
    }

    const ctx = await browser.newContext({ ...devices['iPhone 13'] });
    const page = await ctx.newPage();
    await runFlow(page, base, flows[2]);
    const box = page.locator('.lunchbox');
    await box.screenshot({ path: join(OUT, 'lunchbox-collision.png') });
    await ctx.close();
    console.log('wrote lunchbox-collision.png');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});