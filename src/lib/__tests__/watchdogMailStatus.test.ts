import {describe, expect, it} from 'vitest';
import {watchdogMailLines, type WatchdogMailReceipt} from '@/lib/fish/watchdogMailStatus';

const empty: WatchdogMailReceipt = {configProblem:null,state:'not_attempted',attemptedAt:null,
  acceptedAt:null,providerId:null,error:null};

describe('watchdog mail feedback',()=>{
  it('separates missing credentials and no mail attempt from heartbeat health',()=>{
    expect(watchdogMailLines({...empty,configProblem:'missing_api_key'})).toEqual([
      '报警邮件不可用 · 缺少 Resend 发信密钥','报警邮件 · 暂无发送尝试或回执']);
    expect(watchdogMailLines({...empty,configProblem:'missing_sender'}).join()).toContain('缺少有效发件人');
  });
  it('separates queued, failure and provider acceptance from actual delivery',()=>{
    expect(watchdogMailLines({...empty,state:'pending'}).join()).toContain('等待 Resend 回执');
    expect(watchdogMailLines({...empty,state:'failed',error:'Resend 403'}).join()).toContain('Resend 403');
    const accepted=watchdogMailLines({...empty,state:'accepted',acceptedAt:'2026-12-11T09:30:00Z',providerId:'fixture-123'}).join();
    expect(accepted).toContain('Resend 接受');
    expect(accepted).toContain('17:30:00');
    expect(accepted).toContain('实际送达未核验');
    expect(accepted).toContain('fixture-123');
  });
});
