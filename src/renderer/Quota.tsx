import React from 'react';
import { Runtime } from './model';

function localTime(stamp?: string | null) {
  const date = stamp && new Date(stamp);
  return date && Number.isFinite(date.getTime()) ? date.toLocaleString('zh-CN') : '暂不提供';
}

export function Quota({ runtime }: { runtime?: Runtime }) {
  const quota = runtime?.quota;
  if (!quota?.windows.length) return <p className="hint">额度暂不提供</p>;
  return (
    <details className="quota">
      <summary>查看账号额度 · {quota.windows.length} 个时段</summary>
      <div className="quotaList">
        {quota.windows.map((w, index) => (
          <div className="quotaWindow" key={w.name + index}>
            <b>{w.name}</b>
            <span>剩余 {w.remainingPercent == null ? '暂不提供' : w.remainingPercent.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + '%'}</span>
            <small>{w.minutes != null && w.minutes + ' 分钟 · '}重置 {localTime(w.resetAt)}</small>
          </div>
        ))}
      </div>
      <p className="hint">来源 {quota.source || '暂不提供'} · 更新 {localTime(quota.updatedAt)}</p>
    </details>
  );
}
