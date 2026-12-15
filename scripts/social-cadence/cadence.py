#!/usr/bin/env python3
"""Social cadence pipeline: registry-driven check / board / task sync. Read-only toward platforms.

Commands
  validate                    sanity-check registry.json
  check [--facts F] [--json]  per account: target vs actual today vs 14d average vs stock
  board [--write] [--learning F]   write board rows `cadence-gap` (and `cadence-learning`) into the todo board
  render-tasks [--out DIR]    render task prompt files from templates (+ registry) into DIR
  sync-check [--apply]        compare rendered prompts with ~/.claude/scheduled-tasks/<id>/SKILL.md; --apply copies them
  install                     copy this folder to ~/.claude/skills/social-cadence (global copy for all windows)
Facts file: ~/.claude/social-cadence/facts/YYYY-MM-DD.json written by the daily facts task.
A missing number is reported as unknown, never as 0 (lesson L22).
"""
import argparse, datetime, glob, hashlib, json, os, re, shutil, sys

HERE = os.path.dirname(os.path.abspath(__file__))
HOME = os.path.expanduser('~')
STATE = os.path.join(HOME, '.claude/social-cadence')
BOARD = os.path.join(HOME, '.claude/me-todo-board/todos.json')
TASKS_DIR = os.path.join(HOME, '.claude/scheduled-tasks')
CE_QUEUE = os.path.join(HOME, 'Dropbox/Magic Engine/by-client/08_New_Asian/社媒每日发布/queue.md')
NZ = datetime.timezone(datetime.timedelta(hours=13))  # NZDT; registry tz is informational
MODES = {'server_auto', 'scheduled_task', 'grok_order', 'draft_only', 'paused'}
PLATFORMS = {'Facebook', 'Instagram', 'YouTube', 'TikTok', 'Xiaohongshu'}


def load_registry(path=None):
    return json.load(open(path or os.path.join(HERE, 'registry.json'), encoding='utf-8'))


def today_nz(now=None):
    return (now or datetime.datetime.now(datetime.timezone.utc)).astimezone(NZ).date()


def validate(reg):
    errs, seen = [], set()
    for a in reg['accounts']:
        i = a.get('id')
        if i in seen: errs.append(f'duplicate id {i}')
        seen.add(i)
        if a.get('platform') not in PLATFORMS: errs.append(f'{i}: bad platform')
        if a.get('mode') not in MODES: errs.append(f'{i}: bad mode')
        t = a.get('target_per_day')
        if t is not None and (not isinstance(t, int) or t < 0): errs.append(f'{i}: target_per_day must be null or int>=0')
        if a.get('mode') in ('server_auto', 'scheduled_task', 'grok_order') and not a.get('authorization'):
            errs.append(f'{i}: publishing mode without authorization basis')
        if a.get('mode') == 'draft_only' and t not in (None, 0): errs.append(f'{i}: draft_only account cannot have a publish target')
        if a.get('standard_status') not in ('decided', 'draft_wait_PM', 'not_found', 'paused'): errs.append(f'{i}: bad standard_status')
        has = a.get('target_per_day') not in (None, 0) or a.get('target_per_week') is not None
        if a.get('standard_status') in ('decided', 'draft_wait_PM') and not (has and a.get('standard_source')): errs.append(f'{i}: standard needs a number and a source')
        if a.get('standard_status') == 'not_found' and has: errs.append(f'{i}: not_found cannot carry a number')
        if a.get('mode') == 'paused' and not a.get('paused_until'): errs.append(f'{i}: paused needs paused_until')
        if not a.get('owner_task'): errs.append(f'{i}: owner_task missing')
    for t in reg.get('tasks', []):
        if not os.path.exists(os.path.join(HERE, t['template'])): errs.append(f"task {t['id']}: template missing")
    return errs


def parse_ce_queue(text):
    """-> {'tiktok': {'daily': {date: n}, 'pending': n}, 'youtube': {...}} from queue.md tables."""
    out = {p: {'daily': {}, 'pending': 0} for p in ('tiktok', 'youtube')}
    plat, sec_date = None, None
    for line in text.splitlines():
        if line.startswith('## '):
            if 'TikTok' in line and '@china.express95' in line: plat = 'tiktok'
            elif 'YouTube' in line and '@chinaexpressnz' in line: plat = 'youtube'
            else: plat = None
            m = re.search(r'20\d\d-\d\d-\d\d', line)
            sec_date = m.group(0) if m else None
            continue
        cells = [c.strip() for c in line.strip().strip('|').split('|')] if line.startswith('|') else []
        if plat and cells and re.match(r'^[TY]\d+$', cells[0]):
            status = cells[-1]
            m = re.match(r'已发 (20\d\d-\d\d-\d\d)', status)
            if m: out[plat]['daily'][m.group(1)] = out[plat]['daily'].get(m.group(1), 0) + 1
            elif status.startswith('待发'): out[plat]['pending'] += 1
        elif sec_date and plat is None and len(cells) >= 4 and re.match(r'^V\d', cells[0]):
            if 'youtube.com/shorts' in cells[2]: out['youtube']['daily'][sec_date] = out['youtube']['daily'].get(sec_date, 0) + 1
            if 'tiktok.com' in cells[3]: out['tiktok']['daily'][sec_date] = out['tiktok']['daily'].get(sec_date, 0) + 1
    return out


def latest_facts(path=None):
    if path: return json.load(open(path, encoding='utf-8')), path
    fs = sorted(glob.glob(os.path.join(STATE, 'facts', '*.json')))
    return (json.load(open(fs[-1], encoding='utf-8')), fs[-1]) if fs else ({}, None)


def window(daily, today, days=14, since=None):
    ds = [(today - datetime.timedelta(d)).isoformat() for d in range(days)]
    return {d: daily.get(d, 0) for d in ds if not since or d >= since}


def check(reg, facts, today, ce_text=None):
    rows = []
    ce = parse_ce_queue(ce_text) if ce_text else None
    for a in reg['accounts']:
        r = {'id': a['id'], 'client': a['client'], 'platform': a['platform'], 'mode': a['mode'], 'target': a.get('target_per_day'),
             'target_week': a.get('target_per_week'), 'std': a.get('standard_status'), 'std_note': a.get('standard_note', ''),
             'actual_today': None, 'avg14': None, 'stock_days': None, 'note': '', 'authorization': a['authorization']}
        daily, note, known, since = None, '', False, None
        if a['actual_reader'] == 'file:ce_queue':
            if ce is None: note = '队列文件没读到'
            else:
                k = 'tiktok' if a['platform'] == 'TikTok' else 'youtube'
                daily, known, since = ce[k]['daily'], True, '2026-12-10'
                r['pending'] = ce[k]['pending']
                tgt = a.get('target_per_day') or 1
                r['stock_days'] = round(ce[k]['pending'] / tgt, 1)
                note = '存货=队列「待发」条数（YouTube 另需 Facebook 已公开，实际可发可能更少）'
        else:
            f = facts.get('accounts', {}).get(a['id'])
            if f and f.get('daily'): daily, known, since = f['daily'], True, f.get('since')
            if f: r['stock_days'] = f.get('stock_days'); note = f.get('note', '')
            else: note = '今天没读到这个账号的数据'
        if a['mode'] == 'paused' and today.isoformat() < a['paused_until']: note = f"暂停到 {a['paused_until']}，PM 本人说了才恢复"
        if known:
            w = window(daily, today, since=since)
            r['actual_today'] = w.get(today.isoformat(), 0)
            r['avg14'] = round(sum(w.values()) / len(w), 2)
            r['avg_days'] = len(w)
            w7 = [v for d, v in w.items() if d >= (today - datetime.timedelta(6)).isoformat()]
            r['actual_7d'] = sum(w7) if len(w7) == 7 else None
            r['days_with_posts_14'] = sum(1 for v in w.values() if v)
        r['note'] = note
        if r['target'] is not None and r['actual_today'] is not None:
            r['gap_today'] = max(r['target'] - r['actual_today'], 0)
        if r['target_week'] is not None and r.get('actual_7d') is not None:
            r['gap_7d'] = max(r['target_week'] - r['actual_7d'], 0)
            r['over_std'] = r['actual_7d'] > 2 * r['target_week']
        rows.append(r)
    return rows


def fmt(v, unit=''):
    return '未知' if v is None else f'{v}{unit}'


def std_text(r):
    if r['mode'] == 'paused' or r['std'] == 'paused': return '暂停'
    if r['std'] == 'not_found': return '没查到标准'
    unit = f"每天 {r['target']} 条" if r['target'] else f"每周 {r['target_week']} 条"
    return unit + ('（草案，等 PM 回「定」）' if r['std'] == 'draft_wait_PM' else '')


def gap_text(r):
    if r['std'] in ('not_found', 'paused'): return '缺口不算'
    if r['target'] is not None: return f"今天缺 {fmt(r.get('gap_today'))}"
    s = f"近7天 {fmt(r.get('actual_7d'))}/{r['target_week']}，缺 {fmt(r.get('gap_7d'))}"
    return s + ('，实际远高于标准（原因未核）' if r.get('over_std') else '')


def render_check(rows, today):
    lines = [f'发布节奏核对 {today}（未知=没读到，不是 0）']
    for r in rows:
        lines.append(f"- {r['client']} {r['platform']}：{std_text(r)}｜今天已发 {fmt(r['actual_today'])}｜日均 {fmt(r['avg14'])}（{r.get('avg_days','?')}天）｜{gap_text(r)}｜存货 {fmt(r['stock_days'], '天')}｜{r['note']}")
    return '\n'.join(lines)


def board_item(rows, today, facts_path):
    low = [r for r in rows if r['stock_days'] is not None and r['stock_days'] < 3 and r['mode'] in ('scheduled_task', 'grok_order', 'server_auto')]
    notfound = [r for r in rows if r['std'] == 'not_found']
    draft = [r for r in rows if r['std'] == 'draft_wait_PM']
    short = [r for r in rows if r.get('gap_today') or r.get('gap_7d')]
    over = [r for r in rows if r.get('over_std')]
    unknown = [r for r in rows if r['actual_today'] is None and r['mode'] != 'paused']
    body = '；'.join(f"{r['client']} {r['platform']}（{std_text(r)}）今日{fmt(r['actual_today'])}/{gap_text(r)}/存货{fmt(r['stock_days'], '天')}" for r in rows if r['mode'] != 'paused')
    how = f'{today} 核对：{body}。'
    if low: how += ' 存货不足 3 天：' + '、'.join(f"{r['client']} {r['platform']}" for r in low) + '（要补片）。'
    if unknown: how += ' 没读到：' + '、'.join(f"{r['client']} {r['platform']}" for r in unknown) + '。'
    if over: how += ' 实际远高于文档标准：' + '、'.join(f"{r['client']} {r['platform']}" for r in over) + '（' + over[0]['std_note'] + '）。'
    how += ' 大瑞小红书 12-21 前暂停。'
    return {'id': 'cadence-gap', 'pri': 'P1', 'client': '各客户', 'area': '社媒', 'who': 'AI 窗口',
            'what': f'发布节奏：今天有缺口 {len(short)} 个；没查到标准 {len(notfound)} 个；草案待 PM 回「定」{len(draft)} 个；存货不足 3 天 {len(low)} 个',
            'how': how, 'href': '', 'due': '', 'reply': '有草案等你回「定」' if draft else '不用回（标准都按已有出处，没查到的不替你编）',
            'score': '频率高·IMPACT高·收入中', 'wait': '草案等 PM 回「定」' if draft else '自动跑', 'src': 'scripts/social-cadence cadence.py',
            'card': '', 'unsure': ('；'.join(f"{r['client']} {r['platform']}没读到" for r in unknown + notfound)) if (unknown or notfound) else ''}


def write_board(items, path=BOARD):
    todos = json.load(open(path, encoding='utf-8'))
    ids = {i['id'] for i in items}
    keep = [t for t in todos if t['id'] not in ids]
    bak = f"{path}.bak-cadence-{datetime.datetime.now().strftime('%m%d%H%M%S')}"
    shutil.copy(path, bak)
    json.dump(keep + items, open(path + '.tmp', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    os.replace(path + '.tmp', path)
    return bak, len(todos), len(keep + items)


def body(text):
    """Prompt body without front matter (the scheduler writes its own front matter)."""
    m = re.match(r'^---\n.*?\n---\n', text, re.S)
    return (text[m.end():] if m else text).strip()


def render_task(reg, t):
    return open(os.path.join(HERE, t['template']), encoding='utf-8').read()


def sync_check(reg, apply=False):
    res = []
    for t in reg['tasks']:
        want = render_task(reg, t)
        p = os.path.join(TASKS_DIR, t['id'], 'SKILL.md')
        have = open(p, encoding='utf-8').read() if os.path.exists(p) else None
        state = 'missing' if have is None else ('same' if body(have) == body(want) else 'drift')
        if apply and state != 'same':
            os.makedirs(os.path.dirname(p), exist_ok=True)
            if have is not None: shutil.copy(p, p + '.bak-cadence')
            open(p, 'w', encoding='utf-8').write(want); state += '→written(frontmatter from template)'
        res.append((t['id'], t['cron'], state))
    return res


def install():
    dst = os.path.join(HOME, '.claude/skills/social-cadence')
    os.makedirs(dst, exist_ok=True)
    for f in ('cadence.py', 'registry.json', 'README.md'):
        if os.path.exists(os.path.join(HERE, f)): shutil.copy(os.path.join(HERE, f), dst)
    shutil.copytree(os.path.join(HERE, 'tasks'), os.path.join(dst, 'tasks'), dirs_exist_ok=True)
    skill = os.path.join(dst, 'SKILL.md')
    open(skill, 'w', encoding='utf-8').write('---\nname: social-cadence\ndescription: 社媒发布节奏流水线：登记表（账号×平台×每天条数×授权依据×负责任务）、每天核对缺口写进待办大屏、每周爆款拆解和学习写回。用户说「发布频次」「每天发几条」「社媒流水线」「爆款学习」时使用。源码在仓库 scripts/social-cadence/。\n---\n读 README.md；命令：python3 ~/.claude/skills/social-cadence/cadence.py validate|check|board|sync-check。对外发布只用登记表里写明授权依据的账号。\n')
    return dst


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('cmd', choices=['validate', 'check', 'board', 'render-tasks', 'sync-check', 'install'])
    ap.add_argument('--facts'); ap.add_argument('--registry'); ap.add_argument('--json', action='store_true')
    ap.add_argument('--write', action='store_true'); ap.add_argument('--apply', action='store_true')
    ap.add_argument('--out'); ap.add_argument('--learning'); ap.add_argument('--today'); ap.add_argument('--queue', default=CE_QUEUE)
    a = ap.parse_args()
    reg = load_registry(a.registry)
    today = datetime.date.fromisoformat(a.today) if a.today else today_nz()
    if a.cmd == 'validate':
        e = validate(reg); print('\n'.join(e) if e else f"OK {len(reg['accounts'])} accounts, {len(reg['tasks'])} tasks"); sys.exit(1 if e else 0)
    if a.cmd in ('check', 'board'):
        facts, fpath = latest_facts(a.facts)
        ce_text = open(a.queue, encoding='utf-8').read() if os.path.exists(a.queue) else None
        rows = check(reg, facts, today, ce_text)
        if a.cmd == 'check':
            print(json.dumps(rows, ensure_ascii=False, indent=1) if a.json else render_check(rows, today)); print(f'facts: {fpath or "没有 facts 文件"}'); return
        items = [board_item(rows, today, fpath)]
        if a.learning:
            txt = open(a.learning, encoding='utf-8').read().strip()
            items.append({'id': 'cadence-learning', 'pri': 'P2', 'client': '各客户', 'area': '社媒', 'who': 'AI 窗口', 'what': '本周爆款学习结论（自动写回选题和脚本模板）',
                          'how': txt[:600], 'href': '', 'due': '', 'reply': '不用回', 'score': '频率低·IMPACT中·收入中', 'wait': '自动跑', 'src': 'social-learning-writeback-weekly', 'card': '', 'unsure': ''})
        for i in items: print(i['pri'], i['id'], i['what']); print('  ', i['how'])
        if a.write: print('备份 %s；底稿 %d → %d 条，已写' % write_board(items))
        else: print('（没写）')
    elif a.cmd == 'render-tasks':
        out = a.out or os.path.join(STATE, 'rendered'); os.makedirs(out, exist_ok=True)
        for t in reg['tasks']:
            p = os.path.join(out, t['id'] + '.md'); open(p, 'w', encoding='utf-8').write(render_task(reg, t)); print(p, hashlib.sha1(open(p, 'rb').read()).hexdigest()[:8])
    elif a.cmd == 'sync-check':
        for r in sync_check(reg, a.apply): print(*r)
    elif a.cmd == 'install': print('installed', install())


if __name__ == '__main__': main()
