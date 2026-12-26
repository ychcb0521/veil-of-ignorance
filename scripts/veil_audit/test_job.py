import sys,tempfile,subprocess,unittest
from job import run,load,Path,lock
class Recovery(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory();self.addCleanup(tmp.cleanup)
        self.p=p=Path(tmp.name); self.d=p/'audit'
        def put(name,s):(p/(name+'.csv')).write_text(s,encoding='utf8')
        put('25汇总','阈值,开仓,平仓,R,权益,手续费,资金费,加仓,最低可用\nbase,2,1,1,1015,2,1,0,20\n5,2,1,1,1015,2,1,0,20')
        for k in ('25Dbase','25D5'):
            put(k,'币,信号,入场,退出,毛额,手续费,资金费,净额,保证金,实际R,结论,加仓\nX,2025-01-01 00:00:00,2025-01-01 00:01:00,2025-01-01 02:00:00,10,1,1,10,10,1,盈,0\nY,2025-01-01 00:00:00,2025-01-01 00:01:00,2025-01-01 02:00:00,6,1,0,5,10,0.5,未平,0')
            put(k+'fees','币,入场,结算毫秒,资金费\nX,2025-01-01 00:01:00,1,1')
    def test_crash(self):
        cmd='from job import *;run(Path(sys.argv[1]),Path(sys.argv[2]),1)'
        self.assertEqual(subprocess.call([sys.executable,'-c',cmd,str(self.p),str(self.d)],cwd=Path(__file__).parent),73)
        a=run(self.p,self.d)
        self.assertEqual((a['prior'],a['reused'],a['computed']),('RUNNING',1,1))
        report=Path(a['report'])
        self.assertEqual(load(report)['groups']['25Dbase']['open_positions'],1)
        report.with_name('1.json').write_text('{')
        self.assertEqual(run(self.p,self.d)['computed'],1)
    def test_drift(self):
        run(self.p,self.d)
        f=self.p/'25Dbasefees.csv';old=f.read_bytes()
        f.write_bytes(old[:-1]+b'2')
        with self.assertRaisesRegex(ValueError,'funding'):run(self.p,self.d)
        self.assertEqual(load(self.d/'status.json')['state'],'BLOCKED')
        f.write_bytes(old+b'\n')
        self.assertEqual(run(self.p,self.d)['computed'],2)
    def test_lock(self):
        self.d.mkdir()
        with lock(self.d/'lock'):
            with self.assertRaises(OSError):run(self.p,self.d)
    def test_wrong_closed_count(self):
        f=self.p/'25汇总.csv'
        f.write_bytes(f.read_bytes().replace(b'base,2,1',b'base,2,2'))
        with self.assertRaisesRegex(ValueError,'summary'):run(self.p,self.d)
if __name__=='__main__':unittest.main()
