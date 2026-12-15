import datetime, unittest, cadence as c

QUEUE = """## TikTok（@china.express95）
| # | 片子 | 标题 | 文件 | 状态 |
|---|---|---|---|---|
| T1 | a | b | f | 已发 2026-12-11 https://x 公开 |
| T4 | a | b | f | 待发 |
| T5 | a | b | f | 已发 2026-12-14 https://x 公开 |
## YouTube（@chinaexpressnz）
| Y1 | a | b | f | 已发 2026-12-11 https://y 公开 |
| Y4 | a | b | f | 待发 |
| Y5 | a | b | f | 待发 |
## 2026-12-11 晚 新素材批次
| V1 | https://fb | https://youtube.com/shorts/z | https://www.tiktok.com/@a/video/1 |
"""

class T(unittest.TestCase):
    def test_registry_valid(self): self.assertEqual(c.validate(c.load_registry()), [])
    def test_queue_parse(self):
        q = c.parse_ce_queue(QUEUE)
        self.assertEqual(q['tiktok']['daily'], {'2026-12-11': 2, '2026-12-14': 1}); self.assertEqual(q['tiktok']['pending'], 1)
        self.assertEqual(q['youtube']['daily'], {'2026-12-11': 2}); self.assertEqual(q['youtube']['pending'], 2)
    def test_unknown_not_zero(self):
        rows = c.check(c.load_registry(), {}, datetime.date(2026, 12, 15), None)
        r = {x['id']: x for x in rows}['dari-tiktok']
        self.assertIsNone(r['actual_today']); self.assertIsNone(r['avg14'])
    def test_gap_and_stock(self):
        rows = {x['id']: x for x in c.check(c.load_registry(), {}, datetime.date(2026, 12, 15), QUEUE)}
        t = rows['chinaexpress-tiktok']; self.assertEqual(t['actual_today'], 0); self.assertEqual(t['gap_today'], 1); self.assertEqual(t['stock_days'], 1.0)
    def test_validate_rejects(self):
        reg = c.load_registry(); reg['accounts'][2]['target_per_day'] = 1
        self.assertTrue(any('draft_only' in e or 'not_found' in e for e in c.validate(reg)))
        reg = c.load_registry(); reg['accounts'][3]['standard_source'] = ''
        self.assertTrue(any('standard needs' in e for e in c.validate(reg)))
        reg = c.load_registry(); reg['accounts'][1]['target_per_day'] = 2
        self.assertTrue(any('not_found' in e for e in c.validate(reg)))
        reg = c.load_registry(); reg['accounts'][0]['authorization'] = ''
        self.assertTrue(any('authorization' in e for e in c.validate(reg)))



class W(unittest.TestCase):
    def test_weekly_gap_and_over(self):
        facts = {'accounts': {'dari-youtube': {'daily': {'2026-12-12': 1, '2026-12-13': 2}, 'since': '2026-12-09'}}}
        r = {x['id']: x for x in c.check(c.load_registry(), facts, datetime.date(2026, 12, 15), None)}['dari-youtube']
        self.assertEqual((r['actual_7d'], r['gap_7d']), (3, 0))
        facts = {'accounts': {'cts-facebook': {'daily': {'2026-12-%02d' % d: 4 for d in range(9, 16)}, 'since': '2026-12-09'}}}
        r = {x['id']: x for x in c.check(c.load_registry(), facts, datetime.date(2026, 12, 15), None)}['cts-facebook']
        self.assertTrue(r['over_std'])
    def test_short_window_is_unknown(self):
        facts = {'accounts': {'cts-facebook': {'daily': {'2026-12-15': 4}, 'since': '2026-12-13'}}}
        r = {x['id']: x for x in c.check(c.load_registry(), facts, datetime.date(2026, 12, 15), None)}['cts-facebook']
        self.assertIsNone(r.get('actual_7d'))


if __name__ == '__main__': unittest.main()
